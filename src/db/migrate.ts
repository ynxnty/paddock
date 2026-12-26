import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import type { DatabaseHandle } from "./connection.js";

// Resolves to <repo>/drizzle from both src/db (tsx) and dist/db (compiled output).
const MIGRATIONS_FOLDER = fileURLToPath(new URL("../../drizzle", import.meta.url));

export function runMigrations({ db }: DatabaseHandle): void {
  migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
}
