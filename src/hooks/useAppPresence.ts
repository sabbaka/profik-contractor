import { useReportPresenceMutation } from "@/src/api/profikApi";
import { recordMarkError } from "@/src/utils/activityMarkErrors";
import { useEffect } from "react";
import { AppState } from "react-native";

/**
 * Tells the server someone has the app open: once when a signed-in session
 * starts — a launch, or a sign-in — and again on every return from the
 * background.
 *
 * The server's reminder pushes rest on it. It does not nag a person who is
 * already here, and it only sends "you have not looked yet" to installations
 * that report at all — a build without this hook would be told about offers
 * it showed its owner yesterday.
 *
 * `token` is the auth token: the call needs a session, so a guest sends
 * nothing. The server ignores a repeat within five minutes, so nothing here
 * rate-limits.
 *
 * Fire and forget. Nothing on screen depends on the answer and nothing is
 * retried — the next foreground reports again. What happens to a failure is
 * `recordMarkError`'s call: the server answering wrongly is reported once per
 * session, the rest leaves a breadcrumb.
 */
export function useAppPresence(token: string | null): void {
  const [reportPresence] = useReportPresenceMutation();

  useEffect(() => {
    if (!token) return;

    let reported = false;
    const report = () => {
      reportPresence()
        .unwrap()
        .catch((error: unknown) => {
          reported = recordMarkError(error, "presence", reported);
        });
    };

    report();

    // Only a real trip to the background counts. iOS also goes
    // active → inactive → active for the app switcher, Control Center, a
    // permission prompt or a payment sheet, and nobody "came back" from those.
    let wasInBackground = AppState.currentState === "background";
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "background") {
        wasInBackground = true;
      } else if (next === "active" && wasInBackground) {
        wasInBackground = false;
        report();
      }
    });
    return () => subscription.remove();
  }, [token, reportPresence]);
}
