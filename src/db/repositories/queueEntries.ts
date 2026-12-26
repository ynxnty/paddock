import { count } from "drizzle-orm";
import type { PaddockDatabase } from "../connection.js";
import { queueEntries } from "../schema.js";

export function countQueueEntries(db: PaddockDatabase): number {
  return db.select({ value: count() }).from(queueEntries).get()?.value ?? 0;
}
