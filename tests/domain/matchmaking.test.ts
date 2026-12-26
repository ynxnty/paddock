import { describe, expect, it } from "vitest";
import { findQueueBlock, resolveReadyCheck } from "../../src/domain/index.js";

const NOW = 1_000_000;
const ELIGIBLE = {
  penalty: { level: 0, restrictedUntil: null },
  cooldownUntil: null,
  inActiveSession: false,
} as const;

describe("matchmaking_rules", () => {
  it("blocks_a_player_for_each_disqualifying_condition", () => {
    expect(findQueueBlock(ELIGIBLE, NOW)).toBeNull();
    expect(findQueueBlock({ ...ELIGIBLE, penalty: { level: 5, restrictedUntil: null } }, NOW)).toBe(
      "restricted",
    );
    expect(
      findQueueBlock({ ...ELIGIBLE, penalty: { level: 2, restrictedUntil: NOW + 1 } }, NOW),
    ).toBe("restricted");
    expect(findQueueBlock({ ...ELIGIBLE, cooldownUntil: NOW + 1 }, NOW)).toBe("cooldown");
    expect(findQueueBlock({ ...ELIGIBLE, inActiveSession: true }, NOW)).toBe("in_session");
  });

  it("lets_a_player_back_in_the_moment_a_time_limit_ends", () => {
    const ended = {
      ...ELIGIBLE,
      penalty: { level: 2, restrictedUntil: NOW },
      cooldownUntil: NOW,
    } as const;
    expect(findQueueBlock(ended, NOW)).toBeNull();
  });

  it("resolves_a_ready_check_by_unanimity_or_deadline", () => {
    expect(resolveReadyCheck({ allReady: false, expiresAt: NOW }, NOW - 1)).toBe("waiting");
    expect(resolveReadyCheck({ allReady: true, expiresAt: NOW }, NOW - 1)).toBe("confirmed");
    expect(resolveReadyCheck({ allReady: false, expiresAt: NOW }, NOW)).toBe("timed_out");
  });
});
