import type { PenaltyLevel } from "./types.js";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export const PENALTY_DECAY_INTERVAL_MS = 30 * DAY_MS;

/** The level whose Queue Restriction is indefinite and which never decays. */
export const BAN_LEVEL = 5;

/** Levels 0 and 1 carry no Queue Restriction, and level 5 has no end. */
const RESTRICTION_MS: Partial<Record<PenaltyLevel, number>> = {
  2: 24 * HOUR_MS,
  3: 3 * DAY_MS,
  4: 7 * DAY_MS,
};

/** What made a Penalty Level go up. */
export type ViolationSource = "dnf" | "room_timeout" | "report_malicious";

export type PenaltyEventSource = ViolationSource | "report_unclean" | "decay" | "admin";

export interface PenaltyState {
  level: PenaltyLevel;
  /** Always null at level 5, whose Queue Restriction never ends: ask `isQueueRestricted`. */
  restrictedUntil: number | null;
  /** Start of the current 30-day decay interval. */
  lastEventAt: number | null;
}

export function toPenaltyLevel(value: number): PenaltyLevel {
  if (!Number.isInteger(value) || value < 0 || value > BAN_LEVEL) {
    throw new RangeError(`Penalty Level must be 0 to ${BAN_LEVEL}: ${value}`);
  }
  return value as PenaltyLevel;
}

export function isQueueRestricted(
  state: Pick<PenaltyState, "level" | "restrictedUntil">,
  now: number,
): boolean {
  return (
    state.level === BAN_LEVEL || (state.restrictedUntil !== null && state.restrictedUntil > now)
  );
}

/** One more violation: raises the level and stacks its Queue Restriction on any running one. */
export function addPenalty(state: PenaltyState, now: number): PenaltyState {
  const level = toPenaltyLevel(Math.min(state.level + 1, BAN_LEVEL));
  const restrictedUntil = restrictionEnd(level, Math.max(now, state.restrictedUntil ?? now));
  return { level, restrictedUntil, lastEventAt: now };
}

/** Staff override: replaces the level, and restarts the restriction and the decay interval. */
export function overridePenalty(level: PenaltyLevel, now: number): PenaltyState {
  return { level, restrictedUntil: restrictionEnd(level, now), lastEventAt: now };
}

/** Lowers levels 1 to 4 once per full 30 days without a violation. Level 5 never decays. */
export function decayPenalty(state: PenaltyState, now: number): PenaltyState {
  if (state.level === BAN_LEVEL || state.lastEventAt === null) {
    return state;
  }
  const intervals = Math.floor((now - state.lastEventAt) / PENALTY_DECAY_INTERVAL_MS);
  const steps = Math.min(state.level, intervals);
  if (steps <= 0) {
    return state;
  }
  return {
    ...state,
    level: toPenaltyLevel(state.level - steps),
    // Not `now`: time spent offline or between polls still counts towards the next interval.
    lastEventAt: state.lastEventAt + steps * PENALTY_DECAY_INTERVAL_MS,
  };
}

function restrictionEnd(level: PenaltyLevel, from: number): number | null {
  const duration = RESTRICTION_MS[level];
  return duration === undefined ? null : from + duration;
}
