import * as Sentry from "@sentry/react-native";
import {
  profikApi,
  useRegisterPushTokenMutation,
  useUnregisterPushTokenMutation,
} from "@/src/api/profikApi";
import {
  isChatOnScreen,
  isTransientPushError,
  NEW_JOBS_TYPE,
  readNotificationIds,
  resolveNotificationRoute,
} from "@/src/features/notifications";
import { track } from "@/src/utils/analytics";
import { logError } from "@/src/utils/logger";
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { router, useRootNavigationState, useSegments } from "expo-router";
import { useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { AppState, Platform } from "react-native";
import { useDispatch } from "react-redux";

const PROJECT_ID =
  Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;

/**
 * Pauses before each retry of a registration the network failed. Three tries
 * cover a phone switching networks at launch; past that the device is offline,
 * and the next foreground tries again anyway.
 */
const TRANSIENT_RETRY_DELAYS_MS = [2_000, 10_000, 30_000];

/** The awaits of a registration, reported with a failure. */
type RegistrationStep =
  "permissions" | "channel" | "getExpoPushToken" | "saveToken";

/**
 * Decides what an arriving notification does while the app is open.
 *
 * Everything announces itself except news the reader is already looking at:
 * a message for the offer chat on screen is delivered silently, because
 * `useNotificationInvalidation` below is about to put it in the thread (that
 * screen still polls too — see its own comment). Announcing it would banner,
 * sound and badge a message the reader can already see arrive.
 *
 * Suppression is per offer, not per screen — a message from a different chat
 * still deserves a banner while this one is open.
 */
Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const { offerId } = readNotificationIds(notification.request.content.data);
    const announce = !isChatOnScreen(offerId);
    return {
      shouldShowAlert: announce,
      shouldPlaySound: announce,
      shouldSetBadge: announce,
      shouldShowBanner: announce,
      shouldShowList: announce,
    };
  },
});

/**
 * Registers this device's Expo push token against the signed-in user.
 *
 * `token` is the auth token, not the push token — it is what identifies the
 * account. Keying the effect on it means signing in as a different user
 * re-registers the device; otherwise the previous account keeps receiving this
 * device's notifications.
 *
 * The UI language rides along, because the server has to word a push before the
 * app is anywhere near the screen. It is part of the effect's key for the same
 * reason the auth token is: switching language on the Profile tab has to reach
 * the server, and this is the call that carries it.
 */
export function usePushNotifications(token: string | null) {
  const [registerPushToken] = useRegisterPushTokenMutation();
  const { i18n } = useTranslation();
  const language = i18n.language;
  // Tracks the auth token and language we last registered under, so we retry
  // after a failure (see the foreground retry below) but don't re-register on
  // every render.
  const registeredFor = useRef<string | null>(null);

  useEffect(() => {
    const registrationKey = `${token}:${language}`;
    if (!token || registeredFor.current === registrationKey) return;
    if (!Device.isDevice) return;
    if (!PROJECT_ID) {
      logError(new Error("Missing EAS projectId; cannot register for push"));
      return;
    }
    const projectId = PROJECT_ID;

    let cancelled = false;
    let inFlight = false;
    // Only the first failure of this run goes to Sentry. A phone that can never
    // get a token — Android without Play services — fails on every foreground,
    // and one event per foreground would bury everything else.
    let reported = false;
    // One budget per run — per launch, account and language. Once it is spent,
    // a transient failure waits for the next foreground.
    let transientRetries = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    // `mayPrompt` is false for the retries a foreground triggers: asking again
    // on every return to the app would nag, and on Android the system prompt
    // can come back. A retry only picks up a permission granted in Settings.
    async function register(mayPrompt: boolean) {
      // Named so a failure says which await gave up — PROFIK-CONTRACTOR-8
      // arrived as a bare "Aborted" that could have been any of them.
      let step: RegistrationStep = "permissions";
      try {
        const { status: existingStatus } =
          await Notifications.getPermissionsAsync();
        let finalStatus = existingStatus;

        if (existingStatus !== "granted" && mayPrompt) {
          const { status } = await Notifications.requestPermissionsAsync();
          finalStatus = status;
        }

        if (finalStatus !== "granted") return;

        if (Platform.OS === "android") {
          step = "channel";
          await Notifications.setNotificationChannelAsync("default", {
            name: "Default",
            importance: Notifications.AndroidImportance.MAX,
            vibrationPattern: [0, 250, 250, 250],
          });
        }

        // A run cancelled while it waited on the permission — at launch the
        // effect restarts once as its key settles — leaves the rest to the run
        // that replaced it, rather than fetching a token of its own.
        if (cancelled) return;

        step = "getExpoPushToken";
        const pushToken = await Notifications.getExpoPushTokenAsync({
          projectId,
        });

        // Signed out, or registering under a new account or language, while
        // the token was on its way: that newer run saves its own, and this
        // stale save could land after it — or after logout's unregister.
        if (cancelled) return;

        // unwrap() so a rejected mutation actually throws here — without it the
        // failure is swallowed and we would mark the device as registered.
        step = "saveToken";
        await registerPushToken({
          pushToken: pushToken.data,
          language,
        }).unwrap();
        if (!cancelled) {
          registeredFor.current = registrationKey;
        }
      } catch (err) {
        // registeredFor stays unset, so the next foreground tries again. A
        // cancelled run stays quiet: the run that replaced it reports its own.
        if (cancelled) return;
        // A dropped connection is not ours to fix, and nobody can act on an
        // issue about it: try again after a pause. The breadcrumb still rides
        // along with the next real event, so a device that never gets a token
        // is not left without a trace.
        if (isTransientPushError(err)) {
          const { code, status } = err as { code?: unknown; status?: unknown };
          Sentry.addBreadcrumb({
            category: "push.register",
            level: "warning",
            message: "transient failure",
            data: { step, code, status },
          });
          const delay = TRANSIENT_RETRY_DELAYS_MS[transientRetries++];
          clearTimeout(retryTimer);
          if (delay !== undefined) {
            retryTimer = setTimeout(() => attempt(false), delay);
          }
          return;
        }
        if (!reported) {
          reported = true;
          logError(err, "push:register", { step });
        }
      }
    }

    function attempt(mayPrompt: boolean) {
      if (cancelled || inFlight || registeredFor.current === registrationKey) {
        return;
      }
      inFlight = true;
      void register(mayPrompt).finally(() => {
        inFlight = false;
      });
    }

    attempt(true);

    // This hook lives in the root layout and mounts once per launch, so
    // without a retry here a failed attempt waited for the next cold start —
    // the device went without pushes for as long as the app stayed alive in
    // the background.
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") attempt(false);
    });

    return () => {
      cancelled = true;
      clearTimeout(retryTimer);
      subscription.remove();
    };
  }, [token, language, registerPushToken]);

  useNotificationRouting(token);
  useNotificationInvalidation(token);
}

/**
 * Opens the screen a tapped notification is about.
 *
 * `useLastNotificationResponse` covers both cases in one value: a tap while
 * the app is running, and the tap that launched it from cold. That matters
 * because on a cold start the listener would fire before this hook is
 * mounted, and the notification would be lost.
 *
 * Two things have to be true before navigating, and both can arrive after the
 * response does — so this effect re-runs and retries rather than dropping it:
 *
 *   • the root navigator is mounted, otherwise `router.push` has nothing to
 *     push onto;
 *   • the user is signed in, since every destination is behind the auth gate
 *     and would only bounce back to home.
 */
function useNotificationRouting(token: string | null) {
  const response = Notifications.useLastNotificationResponse();
  const navigationState = useRootNavigationState();
  const segments = useSegments() as unknown as string[];
  // A mounted navigator is not yet a settled one: on a cold start it sits on
  // `app/index.tsx` first, whose `<Redirect>` to the Open tab runs after this
  // effect would already have pushed the chat — and replaces it, so the tap
  // lands on Open Jobs instead. Empty segments mean that redirect has not
  // happened yet.
  const isNavigationReady =
    Boolean(navigationState?.key) && segments.length > 0;

  // Responses stay readable after handling, so remember the last one we acted
  // on. Without this, any re-render would navigate again.
  const handledRef = useRef<string | null>(null);

  useEffect(() => {
    if (!response || !isNavigationReady || !token) return;

    const identifier = response.notification.request.identifier;
    if (handledRef.current === identifier) return;

    const target = resolveNotificationRoute(
      response.notification.request.content.data,
    );

    // Mark it handled either way: a payload we cannot route is not going to
    // become routable on the next render.
    handledRef.current = identifier;
    if (!target) return;

    if (target.tab) {
      // Back to the tabs first, then to the one the push is about. Pushing a
      // tab route from a job or a chat would stack a second tab navigator on
      // top of it — see `NotificationRoute.tab`. Already inside the tabs
      // there is nothing to dismiss and `navigate` just switches tab.
      if (router.canDismiss()) router.dismissAll();
      router.navigate(target.pathname as any);
      return;
    }

    router.push({ pathname: target.pathname, params: target.params } as any);
  }, [response, isNavigationReady, token]);
}

/**
 * Treats an arriving notification as what it already is: the server telling
 * us its data changed.
 *
 * The server knows an offer was accepted, or a message was sent — that is
 * why it sent the push. Polling on a timer to discover the same fact is work
 * both sides can skip, so the notification invalidates the cache entries it
 * is about and RTK Query refetches only what a screen is actually subscribed
 * to. Nothing is fetched when nothing on screen cares.
 *
 * This is arrival, not the tap `useNotificationRouting` handles above: it
 * fires while the user may already be looking at the screen the news
 * belongs to, which is the case a timer served worst. Ported from
 * `profik_client`'s `usePushNotifications.ts`, which dropped its own polling
 * in favour of this for the same reason.
 *
 * Delivery is only guaranteed in the foreground, which is the case that
 * matters here — a notification that arrives in the background is followed
 * by the user opening the app, and `refetchOnFocus` (wired on the queries
 * these tags reach) covers that instead.
 */
function useNotificationInvalidation(token: string | null) {
  const dispatch = useDispatch();

  useEffect(() => {
    if (!token) return;

    const subscription = Notifications.addNotificationReceivedListener(
      (notification) => {
        const data = notification.request.content.data;
        const { jobId, offerId } = readNotificationIds(data);
        const pushType = (data as { type?: string } | null)?.type;

        // Only `type: "message_received"` is a chat message — `offerId`
        // alone also carries "offer_created"/"job_completed" pushes about
        // the same conversation, and counting those would overstate how
        // often a client actually wrote something.
        if (offerId && pushType === "message_received") {
          track("chat_message_received");
        }
        // Fires on the actual status transition, not on every time the
        // contractor happens to look at an already-completed job — the
        // job detail screen used to report this on view, which both
        // double-counted a job revisited later and never fired at all for
        // one nobody reopened. `offer_price_kc` isn't in the push payload,
        // so it goes out without one; see `AnalyticsEventMap`.
        if (jobId && pushType === "job_completed") {
          track("job_completed", { job_id: jobId });
        }

        const tags: any[] = [];
        if (offerId) {
          // Mirrors sendOfferMessage's own invalidation in profikApi.ts —
          // this chat's thread plus the two blunt tags that keep the
          // Messages list and its unread badge in step.
          tags.push(
            { type: "OfferMessages", id: offerId },
            "Conversations",
            "Unread",
          );
        }
        if (jobId) {
          // Mirrors createOffer's own invalidation — the job itself, its
          // offer, and both list-level tags so My Jobs and Open Jobs pick
          // up a status change without needing their own poll.
          tags.push(
            { type: "Jobs", id: jobId },
            { type: "Jobs", id: "LIST" },
            { type: "Offers", id: jobId },
            { type: "Offers", id: "LIST" },
            "Jobs",
          );
        }

        if (pushType === NEW_JOBS_TYPE) {
          // The digest names no job, so nothing above caught it — and the
          // feed it announces is a mounted tab, which `refetchOnFocus` only
          // refreshes when the app itself comes back to the foreground.
          tags.push({ type: "Jobs", id: "LIST" }, "Jobs");
        }

        if (tags.length === 0) return;
        dispatch(profikApi.util.invalidateTags(tags));
      },
    );

    return () => subscription.remove();
  }, [dispatch, token]);
}

/**
 * Clears this device's push token server-side. Must be called while the auth
 * token is still present, i.e. before the logout action clears it.
 */
export function useUnregisterPushToken() {
  const [unregisterPushToken] = useUnregisterPushTokenMutation();

  return useCallback(async () => {
    try {
      await unregisterPushToken().unwrap();
    } catch (err) {
      // Best-effort: never block logout on this.
      logError(err);
    }
  }, [unregisterPushToken]);
}
