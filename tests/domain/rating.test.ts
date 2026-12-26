import { describe, expect, it } from "vitest";
import {
  approvalQuorum,
  calculateMmrFromMu,
  DEFAULT_MU,
  DEFAULT_SIGMA,
  formatPlayerId,
  INITIAL_MMR,
  rateStandings,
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

  // Worked out from the formula without openskill. With beta = sigma / 2, c^2 = 2 * (sigma^2 +
  // beta^2) and a win probability of 1/2, mu moves by sigma^2 / (2 * c).
  it("moves_two_new_players_apart_by_the_same_amount", () => {
    const newcomer = { mu: DEFAULT_MU, sigma: DEFAULT_SIGMA };
    const [winner, loser] = rateStandings([
      { ...newcomer, rank: 1 },
      { ...newcomer, rank: 2 },
    ]);
    expect(winner?.mu).toBeCloseTo(27.6352, 4);
    expect(loser?.mu).toBeCloseTo(22.3648, 4);
    expect(winner?.sigma).toBeCloseTo(8.0655, 4);
  });

  it("rates_tied_players_alike_whatever_the_order_of_the_input", () => {
    const newcomer = { mu: DEFAULT_MU, sigma: DEFAULT_SIGMA };
    const rated = rateStandings([3, 1, 3, 2].map((rank) => ({ ...newcomer, rank })));
    const [tied, first, alsoTied, second] = rated.map((skill) => skill.mu);
    expect(tied).toBe(alsoTied);
    expect(first).toBeGreaterThan(second ?? Number.NaN);
    expect(second).toBeGreaterThan(tied ?? Number.NaN);
  });
});
