import Database from "better-sqlite3";
import { type BetterSQLite3Database, drizzle } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema.js";

export type PaddockDatabase = BetterSQLite3Database<typeof schema>;

export interface DatabaseHandle {
  sqlite: Database.Database;
  db: PaddockDatabase;
}

export function openDatabase(databasePath: string): DatabaseHandle {
  const sqlite = new Database(databasePath);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("busy_timeout = 5000");
  sqlite.pragma("foreign_keys = ON");

  const db = drizzle(sqlite, { schema });
  return { sqlite, db };
}

export function runImmediateTransaction<T>(sqlite: Database.Database, work: () => T): T {
  const tx = sqlite.transaction(work);
  return tx.immediate();
}
