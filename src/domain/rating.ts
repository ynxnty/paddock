export const DEFAULT_MU = 25;
export const DEFAULT_SIGMA = 25 / 3;
export const INITIAL_MMR = 1500;
export const MMR_SCALE = 40;
export const MMR_FLOOR = 0;

export function calculateMmrFromMu(mu: number): number {
  return Math.max(MMR_FLOOR, Math.round(INITIAL_MMR + (mu - DEFAULT_MU) * MMR_SCALE));
}
