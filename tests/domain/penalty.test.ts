import { describe, expect, it } from "vitest";
import {
  addPenalty,
  decayPenalty,
  isQueueRestricted,
  overridePenalty,
  type PenaltyLevel,
  type PenaltyState,
  parsePlayerId,
  toPenaltyLevel,
} from "../../src/domain/index.js";

const NOW = Date.UTC(2027, 0, 1);
const HOUR = 3_600_000;
const DAY = 86_400_000;

const state = (
  level: PenaltyLevel,
  restrictedUntil: number | null = null,
  lastEventAt: number | null = NOW - DAY,
): PenaltyState => ({ level, restrictedUntil, lastEventAt });

describe("penalty_rules", () => {
  it("raises_one_level_per_violation_with_the_restriction_of_the_new_level", () => {
    const expected: [PenaltyLevel, PenaltyLevel, number | null][] = [
      [0, 1, null],
      [1, 2, NOW + 24 * HOUR],
      [2, 3, NOW + 3 * DAY],
      [3, 4, NOW + 7 * DAY],
      [4, 5, null],
      [5, 5, null],
    ];
    for (const [before, level, restrictedUntil] of expected) {
      expect(addPenalty(state(before), NOW)).toEqual({ level, restrictedUntil, lastEventAt: NOW });
    }
  });

  it("stacks_a_new_restriction_on_the_one_still_running", () => {
    const running = NOW + 5 * HOUR;
    expect(addPenalty(state(1, running), NOW).restrictedUntil).toBe(NOW + 29 * HOUR);
    expect(addPenalty(state(2, running), NOW).restrictedUntil).toBe(NOW + 77 * HOUR);
    expect(addPenalty(state(3, running), NOW).restrictedUntil).toBe(NOW + 173 * HOUR);

    const expired = NOW - 5 * HOUR;
    expect(addPenalty(state(0, expired), NOW).restrictedUntil).toBeNull();
    expect(addPenalty(state(2, expired), NOW).restrictedUntil).toBe(NOW + 3 * DAY);
  });

  it("makes_the_restriction_indefinite_at_level_five_even_while_restricted", () => {
    const banned = addPenalty(state(4, NOW + DAY), NOW);
    expect(banned).toMatchObject({ level: 5, restrictedUntil: null });
    expect(isQueueRestricted(banned, NOW + 10_000 * DAY)).toBe(true);
  });

  it("restricts_until_the_expiry_and_not_at_levels_zero_and_one", () => {
    expect(isQueueRestricted(state(2, NOW + 1), NOW)).toBe(true);
    expect(isQueueRestricted(state(2, NOW), NOW)).toBe(false);
    expect(isQueueRestricted(state(1), NOW)).toBe(false);
    expect(isQueueRestricted(state(0), NOW)).toBe(false);
  });

  it("decays_levels_one_to_four_once_per_thirty_days", () => {
    for (const level of [1, 2, 3, 4] as const) {
      const before = state(level, null, NOW);
      expect(decayPenalty(before, NOW + 30 * DAY - 1)).toEqual(before);
      expect(decayPenalty(before, NOW + 30 * DAY)).toMatchObject({
        level: level - 1,
        lastEventAt: NOW + 30 * DAY,
      });
    }
    expect(decayPenalty(state(3, null, NOW), NOW + 65 * DAY)).toMatchObject({
      level: 1,
      lastEventAt: NOW + 60 * DAY,
    });
    expect(decayPenalty(state(2, null, NOW), NOW + 900 * DAY).level).toBe(0);
  });

  it("never_decays_level_five", () => {
    const banned = state(5, null, NOW);
    expect(decayPenalty(banned, NOW + 3_650 * DAY)).toEqual(banned);
  });

  it("restarts_the_restriction_and_the_decay_interval_on_a_staff_override", () => {
    const expected: [PenaltyLevel, number | null][] = [
      [0, null],
      [1, null],
      [2, NOW + 24 * HOUR],
      [3, NOW + 3 * DAY],
      [4, NOW + 7 * DAY],
      [5, null],
    ];
    for (const [level, restrictedUntil] of expected) {
      expect(overridePenalty(level, NOW)).toEqual({ level, restrictedUntil, lastEventAt: NOW });
    }
  });

  it("accepts_only_levels_zero_to_five", () => {
    expect([0, 5].map(toPenaltyLevel)).toEqual([0, 5]);
    for (const invalid of [-1, 6, 1.5, Number.NaN]) {
      expect(() => toPenaltyLevel(invalid)).toThrow(RangeError);
    }
  });

  it("reads_player_ids_as_staff_type_them", () => {
    expect([" P0001 ", "p0012", "P12345"].map(parsePlayerId)).toEqual([1, 12, 12_345]);
    expect(["", "1", "P1", "P0001x", "<@200000000000000001>"].map(parsePlayerId)).toEqual(
      Array(5).fill(null),
    );
  });
});
