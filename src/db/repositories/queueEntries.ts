import { asc, count, desc, eq, inArray, max } from "drizzle-orm";
import type { PaddockDatabase } from "../connection.js";
import { queueEntries } from "../schema.js";

export function countQueueEntries(db: PaddockDatabase): number {
  return db.select({ value: count() }).from(queueEntries).get()?.value ?? 0;
}

/** Waiting Player IDs, first in line first. */
export function listQueue(db: PaddockDatabase): number[] {
  return db
    .select({ playerId: queueEntries.playerId })
    .from(queueEntries)
    .orderBy(desc(queueEntries.priority), asc(queueEntries.enqueuedAt))
    .all()
    .map((row) => row.playerId);
}

export function isQueued(db: PaddockDatabase, playerId: number): boolean {
  return (
    db.select().from(queueEntries).where(eq(queueEntries.playerId, playerId)).get() !== undefined
  );
}

/** Priority entries wait ahead of all others. */
export function insertQueueEntry(
  db: PaddockDatabase,
  playerId: number,
  priority: boolean,
  now: number,
): void {
  const last =
    db
      .select({ at: max(queueEntries.enqueuedAt) })
      .from(queueEntries)
      .get()?.at ?? 0;
  // Strictly increasing, so that arrivals within one millisecond keep their order.
  const enqueuedAt = Math.max(now, last + 1);
  db.insert(queueEntries).values({ playerId, priority, enqueuedAt }).run();
}

/** Returns how many of the Players were actually waiting. */
export function deleteQueueEntries(db: PaddockDatabase, playerIds: number[]): number {
  return db.delete(queueEntries).where(inArray(queueEntries.playerId, playerIds)).run().changes;
}
