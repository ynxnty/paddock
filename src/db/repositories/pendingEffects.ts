import { and, asc, eq, isNull, lte } from "drizzle-orm";
import type { DiscordEffect } from "../../domain/index.js";
import type { PaddockDatabase } from "../connection.js";
import { pendingEffects } from "../schema.js";

export interface PendingEffect {
  id: number;
  attempts: number;
  effect: DiscordEffect;
}

/** Call inside the transaction that commits the state change this effect belongs to. */
export function enqueueEffect(db: PaddockDatabase, effect: DiscordEffect, now: number): number {
  const { type, ...payload } = effect;
  const row = db
    .insert(pendingEffects)
    .values({ type, payloadJson: JSON.stringify(payload), nextRetryAt: now })
    .returning({ id: pendingEffects.id })
    .get();
  return row.id;
}

export function findIncompleteEffect(db: PaddockDatabase, id: number): PendingEffect | undefined {
  const row = db
    .select()
    .from(pendingEffects)
    .where(and(eq(pendingEffects.id, id), isNull(pendingEffects.completedAt)))
    .get();
  if (row === undefined) {
    return undefined;
  }
  // enqueueEffect is the only writer of these two columns.
  const effect = { type: row.type, ...JSON.parse(row.payloadJson) } as DiscordEffect;
  return { id: row.id, attempts: row.attempts, effect };
}

export function listDueEffectIds(db: PaddockDatabase, now: number): number[] {
  return db
    .select({ id: pendingEffects.id })
    .from(pendingEffects)
    .where(and(isNull(pendingEffects.completedAt), lte(pendingEffects.nextRetryAt, now)))
    .orderBy(asc(pendingEffects.id))
    .all()
    .map((row) => row.id);
}

export function completeEffect(db: PaddockDatabase, id: number, now: number): void {
  db.update(pendingEffects)
    .set({ completedAt: now })
    .where(and(eq(pendingEffects.id, id), isNull(pendingEffects.completedAt)))
    .run();
}

export function rescheduleEffect(
  db: PaddockDatabase,
  id: number,
  attempts: number,
  nextRetryAt: number,
): void {
  db.update(pendingEffects)
    .set({ attempts, nextRetryAt })
    .where(and(eq(pendingEffects.id, id), isNull(pendingEffects.completedAt)))
    .run();
}

/** Cancels the backoff of every incomplete effect. */
export function makeIncompleteEffectsDue(db: PaddockDatabase, now: number): void {
  db.update(pendingEffects)
    .set({ nextRetryAt: now })
    .where(isNull(pendingEffects.completedAt))
    .run();
}
