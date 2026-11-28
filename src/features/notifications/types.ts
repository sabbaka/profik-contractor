/**
 * The `data` object the backend attaches to a push notification.
 *
 * Nothing in `openapi.json` describes this — it is a contract between the
 * server's notification sender and this file. Keep the two in step, and in
 * step with `profik_client`'s copy of this same file.
 *
 * The ids are what routing goes by. `type` is read when present but is not
 * required: an id is enough to know where the notification points, which keeps
 * the app working if the server renames an event. The exception is a push
 * with no id at all — "new_jobs", the digest of new jobs — which opens the
 * Open Jobs feed. That push exists only in this app; `profik_client` has no
 * such case.
 */
export interface PushPayload {
  /** e.g. "offer_created", "message_received", "job_completed", "new_jobs". Optional. */
  type?: string;
  /** Job the notification is about. Routes to the job details screen. */
  jobId?: string;
  /** Offer whose chat the notification is about. Routes to that chat. */
  offerId?: string;
}

/** Where a tapped notification leads. */
export interface NotificationRoute {
  pathname: string;
  params: Record<string, string>;
  /**
   * Set when the destination is one of the tabs rather than a screen that
   * goes on top of them. A tab must be switched to, never pushed: pushed from
   * a job or a chat it would mount a second tab bar above that screen, with
   * its own header, its own filters and a back gesture leading to the first.
   */
  tab?: true;
}
