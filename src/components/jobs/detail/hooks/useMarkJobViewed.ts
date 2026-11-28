import { useMarkJobViewedMutation } from "@/src/api/profikApi";
import { useIsGuest } from "@/src/features/auth/hooks/useIsGuest";
import { recordMarkError } from "@/src/utils/activityMarkErrors";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";

interface UseMarkJobViewedOptions {
  jobId: string | undefined;
  /** The job has loaded and is drawn. A spinner or an error is not a view. */
  enabled: boolean;
}

/**
 * Tells the server this job's details were opened, so its new-jobs pushes stop
 * advertising a job the reader has already looked at.
 *
 * Opening the details is the view. A card scrolled past in Open Jobs is not,
 * which is why this is its own call and not a side effect of the feed or of
 * `GET /jobs/{id}` — that one is also refetched in the background.
 *
 * "Opened" is three things at once: this screen is the focused one, the app is
 * in the foreground, and the job is on it. Sent once per job for as long as
 * the screen stays mounted.
 *
 * Signed-in only: the endpoint needs a session, and a guest browsing without
 * an account has no pushes to hold back. The server ignores a view of the
 * reader's own job, so nothing here checks for it.
 *
 * Fire and forget, like `useAppPresence`. A failure is tried again on the next
 * return to the screen or to the app.
 */
export function useMarkJobViewed({
  jobId,
  enabled,
}: UseMarkJobViewedOptions): void {
  const [markJobViewed] = useMarkJobViewedMutation();
  const isGuest = useIsGuest();

  const [focused, setFocused] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );

  // Counts returns to the foreground rather than holding a boolean: a return
  // has to re-run the effect below even when nothing else changed, so a mark
  // that failed, or was held back in the background, goes out.
  const [foregrounds, setForegrounds] = useState(0);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") setForegrounds((count) => count + 1);
    });
    return () => subscription.remove();
  }, []);

  const marked = useRef<string | null>(null);
  const reported = useRef(false);

  useEffect(() => {
    if (!enabled || isGuest || !focused || !jobId) return;
    if (AppState.currentState !== "active") return;
    if (marked.current === jobId) return;
    marked.current = jobId;

    markJobViewed(jobId)
      .unwrap()
      .catch((error: unknown) => {
        // Not marked after all: the next look at the job sends it again.
        if (marked.current === jobId) marked.current = null;
        reported.current = recordMarkError(error, "jobView", reported.current);
      });
  }, [enabled, isGuest, focused, foregrounds, jobId, markJobViewed]);
}
