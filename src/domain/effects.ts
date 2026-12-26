import type { PanelKey } from "./panels.js";

/** A Discord side effect recorded in the outbox and retried until Discord accepts it. */
export type DiscordEffect =
  | { type: "delete_thread"; threadId: string }
  | {
      type: "sync_record_holder_role";
      roleId: string;
      newHolderDiscordId: string | null;
      previousHolderDiscordId: string | null;
    }
  | { type: "update_embed"; panelKey: PanelKey }
  | { type: "notify_user"; discordUserId: string; content: string };
