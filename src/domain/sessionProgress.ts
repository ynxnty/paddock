import { MINUTE_MS } from "./matchmaking.js";
import { approvalQuorum, type SessionState } from "./types.js";

export const ROOM_SETUP_MS = 10 * MINUTE_MS;
export const RACING_MS = 60 * MINUTE_MS;
export const SUBMITTING_MS = 30 * MINUTE_MS;
/** How long after the room ID was issued only the Host may end the race. */
export const HOST_ONLY_FINISH_MS = 10 * MINUTE_MS;

/** Until the race starts, the Host can change and the Players can call the Session off. */
export function isBeforeRace(state: SessionState): boolean {
  return state === "HOST_VOTE" || state === "ROOM_SETUP";
}

export interface VoteTally {
  count: number;
  needed: number;
}

/** Leave the Host out of `voterCount` for votes that the Host cannot cast. */
export function tallyVotes(count: number, voterCount: number): VoteTally {
  return { count, needed: approvalQuorum(voterCount) };
}

export function hasMajority({ count, needed }: VoteTally): boolean {
  return count >= needed;
}

export interface HostCandidate {
  playerId: number;
  hostDeclined: boolean;
  hostVolunteered: boolean;
}

/** Draws from the volunteers, or from everyone who has not declined. Null when nobody is left. */
export function drawHost(
  candidates: readonly HostCandidate[],
  random: () => number,
): number | null {
  const willing = candidates.filter((candidate) => !candidate.hostDeclined);
  const volunteers = willing.filter((candidate) => candidate.hostVolunteered);
  return pick(volunteers.length > 0 ? volunteers : willing, random)?.playerId ?? null;
}

/** The Course with the most votes. Ties, including no votes at all, are drawn. */
export function selectCourse(
  courseIds: readonly string[],
  votes: readonly (string | null)[],
  random: () => number,
): string {
  const counted = courseIds.map((id) => ({
    id,
    count: votes.filter((vote) => vote === id).length,
  }));
  const most = Math.max(...counted.map(({ count }) => count));
  const selected = pick(
    counted.filter(({ count }) => count === most),
    random,
  );
  if (selected === undefined) {
    throw new Error("A Session needs at least one Course to vote on");
  }
  return selected.id;
}

/** Accepts full-width digits, spaces and hyphens as people type them. Null when it is not 16 digits. */
export function normalizeRoomId(input: string): string | null {
  const digits = input.normalize("NFKC").replace(/[\s-]/g, "");
  return /^\d{16}$/.test(digits) ? digits : null;
}

/** When Players other than the Host may start voting to end the race. */
export function finishVoteOpensAt(racingExpiresAt: number): number {
  return racingExpiresAt - RACING_MS + HOST_ONLY_FINISH_MS;
}

export type CancellationReason =
  "ready_check_timeout" | "majority_vote" | "no_host" | "room_timeout" | "voided";

/** Why a cancelled Session ended, read from how far it had come. */
export function explainCancellation(session: {
  allReady: boolean;
  majorityVoted: boolean;
  hasHost: boolean;
  hasRoom: boolean;
}): CancellationReason {
  if (!session.allReady) {
    return "ready_check_timeout";
  }
  if (session.majorityVoted) {
    return "majority_vote";
  }
  if (!session.hasHost) {
    return "no_host";
  }
  return session.hasRoom ? "voided" : "room_timeout";
}

function pick<T>(items: readonly T[], random: () => number): T | undefined {
  return items[Math.floor(random() * items.length)];
}
