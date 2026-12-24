import { describe, expect, it } from "vitest";
import {
  approvalQuorum,
  calculateMmrFromMu,
  DEFAULT_MU,
  formatPlayerId,
  INITIAL_MMR,
} from "../../src/domain/index.js";

describe("rating_formula", () => {
  it("maps_default_mu_to_1500_mmr", () => {
    expect(calculateMmrFromMu(DEFAULT_MU)).toBe(INITIAL_MMR);
  });

  it("scales_linearly_by_40_and_clamps_at_zero", () => {
    expect(calculateMmrFromMu(DEFAULT_MU + 2.5)).toBe(1600);
    expect(calculateMmrFromMu(DEFAULT_MU - 2.5)).toBe(1400);
    expect(calculateMmrFromMu(-100)).toBe(0);
  });

  it("computes_player_id_and_approval_quorum", () => {
    expect(formatPlayerId(1)).toBe("P0001");
    expect(approvalQuorum(12)).toBe(7);
    expect(approvalQuorum(6)).toBe(4);
  });
});
