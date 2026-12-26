import type { PanelKey } from "./panels.js";

/**
 * A Discord side effect recorded in the outbox and retried until Discord accepts it.
 * Effects that mirror state name only what to sync: the state is read when they run, so an old retry
 * can never overwrite a newer result.
 */
export type DiscordEffect =
  | { type: "delete_thread"; threadId: string }
  | { type: "sync_session_thread"; sessionId: number }
  | { type: "request_ta_review"; submissionId: number }
  | { type: "sync_record_holder_role"; courseId: string }
  | { type: "update_embed"; panelKey: PanelKey }
  | { type: "notify_user"; discordUserId: string; content: string }
  | { type: "notify_admin_log"; content: string };
