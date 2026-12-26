import { rate } from "openskill";

export const DEFAULT_MU = 25;
export const DEFAULT_SIGMA = 25 / 3;
export const INITIAL_MMR = 1500;
export const MMR_SCALE = 40;
export const MMR_FLOOR = 0;

export interface Skill {
  mu: number;
  sigma: number;
}

export function calculateMmrFromMu(mu: number): number {
  return Math.max(MMR_FLOOR, Math.round(INITIAL_MMR + (mu - DEFAULT_MU) * MMR_SCALE));
}

/** The same entries with their new Plackett-Luce skills. Ranks start at 1; equal ranks are ties. */
export function rateStandings<T extends Skill & { rank: number }>(standings: readonly T[]): T[] {
  const rated = rate(
    standings.map(({ mu, sigma }) => [{ mu, sigma }]),
    { rank: standings.map(({ rank }) => rank) },
  );
  return standings.map((entry, index) => {
    const skill = rated[index]?.[0];
    if (skill === undefined) {
      throw new Error("openskill did not rate every entry");
    }
    return { ...entry, mu: skill.mu, sigma: skill.sigma };
  });
}
