import type { TaSubmission } from "../domain/index.js";

export interface PanelCourse {
  id: string;
  name: string;
  laps: number;
}

export interface RankedCourse extends PanelCourse {
  /** Personal bests, fastest first. */
  ranking: { ign: string; timeMs: number }[];
}

/** Everything a persistent embed displays, independent of how Discord renders it. */
export type PanelView =
  | { key: "queue"; waitingCount: number; sessionPlayerCount: number }
  | { key: "rotation"; current: PanelCourse[] | null; next: PanelCourse[] | null }
  | { key: "ta_ranking"; courses: RankedCourse[] | null };

/**
 * Every method must be safe to repeat: the outbox retries a call whenever it cannot tell that the
 * previous attempt succeeded. A target that no longer exists counts as success.
 */
export interface DiscordGateway {
  deleteThread(threadId: string): Promise<void>;
  /** Leaves the role on the given member only, or on nobody when null. */
  syncRecordHolderRole(roleId: string, holderDiscordId: string | null): Promise<void>;
  notifyUserOrFallback(discordUserId: string, content: string): Promise<void>;
  /** Posts the submission with approve and reject buttons for Staff. */
  requestTaReview(submission: TaSubmission): Promise<void>;
  notifyAdminLog(content: string): Promise<void>;
  /** Edits the existing message, or posts a new one if it is null or deleted. Returns its ID. */
  publishPanel(
    channelId: string,
    existingMessageId: string | null,
    view: PanelView,
  ): Promise<string>;
}
