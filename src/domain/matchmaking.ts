import { isQueueRestricted, type PenaltyState } from "./penalty.js";

export const MINUTE_MS = 60 * 1000;

export const READY_CHECK_MS = 3 * MINUTE_MS;
export const HOST_VOTE_MS = 2 * MINUTE_MS;
export const QUEUE_COOLDOWN_MS = MINUTE_MS;
/** How long the thread of a cancelled Session stays readable. */
export const CANCELLED_THREAD_GRACE_MS = 5 * MINUTE_MS;
export const COMPLETED_THREAD_GRACE_MS = 20 * MINUTE_MS;

export interface QueueStanding {
  penalty: Pick<PenaltyState, "level" | "restrictedUntil">;
  cooldownUntil: number | null;
  inActiveSession: boolean;
}

export type QueueBlock = "restricted" | "cooldown" | "in_session";

/** Why a Player may not be in the Match Queue, or null when they may. */
export function findQueueBlock(standing: QueueStanding, now: number): QueueBlock | null {
  if (isQueueRestricted(standing.penalty, now)) {
    return "restricted";
  }
  if (standing.cooldownUntil !== null && standing.cooldownUntil > now) {
    return "cooldown";
  }
  return standing.inActiveSession ? "in_session" : null;
}

export function resolveReadyCheck(
  { allReady, expiresAt }: { allReady: boolean; expiresAt: number },
  now: number,
): "waiting" | "confirmed" | "timed_out" {
  if (now >= expiresAt) {
    return "timed_out";
  }
  return allReady ? "confirmed" : "waiting";
}
