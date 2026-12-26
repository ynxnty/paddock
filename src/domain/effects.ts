import type { PanelKey } from "./panels.js";

/**
 * A Discord side effect recorded in the outbox and retried until Discord accepts it.
 * Effects that mirror state name only what to sync: the state is read when they run, so an old retry
 * can never overwrite a newer result.
 */
export type DiscordEffect =
  | { type: "delete_thread"; threadId: string }
  /** With `repost`, the message moves to the end of the thread and notifies the Players again. */
  | { type: "sync_session_thread"; sessionId: number; repost?: true }
  /** Copies the image to the proof archive, where it outlives the thread. */
  | { type: "archive_proof"; proofId: number }
  | { type: "request_ta_review"; submissionId: number }
  | { type: "request_report_review"; reportId: number }
  | { type: "sync_record_holder_role"; courseId: string }
  | { type: "update_embed"; panelKey: PanelKey }
  | { type: "notify_user"; discordUserId: string; content: string }
  | { type: "notify_admin_log"; content: string }
  /** Mentions Staff in the admin log channel. */
  | { type: "notify_staff"; content: string };
