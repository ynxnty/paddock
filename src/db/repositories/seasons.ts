import { eq } from "drizzle-orm";
import type { PaddockDatabase } from "../connection.js";
import { seasons } from "../schema.js";

const DEFAULT_SEASON_NAME = "Season 1";

export function ensureActiveSeason(db: PaddockDatabase, now: number): void {
  const active = db.select().from(seasons).where(eq(seasons.isActive, true)).get();
  if (active === undefined) {
    db.insert(seasons).values({ name: DEFAULT_SEASON_NAME, isActive: true, startedAt: now }).run();
  }
}
