import type { MapConfig } from "../config/index.js";
import {
  type DatabaseHandle,
  ensureActiveSeason,
  runImmediateTransaction,
  runMigrations,
  syncCourses,
} from "../db/index.js";

export function initializeDatabase(
  handle: DatabaseHandle,
  mapConfig: MapConfig,
  now: number = Date.now(),
): void {
  runMigrations(handle);
  runImmediateTransaction(handle.sqlite, () => {
    ensureActiveSeason(handle.db, now);
    syncCourses(handle.db, mapConfig.courses);
  });
}
