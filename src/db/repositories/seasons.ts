import { eq } from "drizzle-orm";
import type { PaddockDatabase } from "../connection.js";
import { seasons } from "../schema.js";

const DEFAULT_SEASON_NAME = "Season 1";

export function ensureActiveSeason(db: PaddockDatabase, now: number): void {
  if (findActiveSeason(db) === undefined) {
    db.insert(seasons).values({ name: DEFAULT_SEASON_NAME, isActive: true, startedAt: now }).run();
  }
}

export function getActiveSeasonId(db: PaddockDatabase): number {
  const active = findActiveSeason(db);
  if (active === undefined) {
    throw new Error("No active Season");
  }
  return active.id;
}

function findActiveSeason(db: PaddockDatabase): { id: number } | undefined {
  return db.select({ id: seasons.id }).from(seasons).where(eq(seasons.isActive, true)).get();
}
