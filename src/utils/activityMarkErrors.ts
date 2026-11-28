import * as Sentry from "@sentry/react-native";
import { isTransientPushError } from "@/src/features/notifications";
import { logError } from "@/src/utils/logger";

/**
 * Whether a failed activity mark — "opened the app", "looked at this" — is
 * worth a report. These calls are fire-and-forget and are sent again the next
 * time the thing happens, so most ways of failing are not news:
 *
 *   • offline or timed out — the phone had no network;
 *   • aborted — the session ended under the request. Signing out and a 401
 *     both reset the API state, which aborts whatever is in flight, and RTK
 *     Query rejects that as `{ name: "AbortError", message: "Aborted" }`;
 *   • 401 — `baseQueryWithReauth` signs the user out; it is handled.
 *
 * What is left is the server answering wrongly, which someone should hear of.
 *
 * Mirrored in the other Profik app; keep the two copies in step.
 */
export function isReportableMarkError(error: unknown): boolean {
  if (isTransientPushError(error)) return false;
  if (!error || typeof error !== "object") return true;
  const { name, status } = error as { name?: unknown; status?: unknown };
  return name !== "AbortError" && status !== 401;
}

/**
 * What a hook does with a failed mark. The first reportable failure of a
 * session goes to `logError`; everything else — the expected failures above,
 * and repeats of one already reported — leaves a breadcrumb, so a later event
 * still shows that marks were not getting through.
 *
 * Returns whether a failure has now been reported, for the caller to hold on
 * to and pass back in: one broken endpoint is one Sentry event, not one per
 * foreground.
 */
export function recordMarkError(
  error: unknown,
  context: string,
  alreadyReported: boolean,
): boolean {
  if (!alreadyReported && isReportableMarkError(error)) {
    logError(error, context);
    return true;
  }
  const { name, status } = (error ?? {}) as {
    name?: unknown;
    status?: unknown;
  };
  Sentry.addBreadcrumb({
    category: `activity.${context}`,
    level: "warning",
    message: "mark not sent",
    data: { name, status },
  });
  return alreadyReported;
}
