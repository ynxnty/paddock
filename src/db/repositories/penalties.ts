import { and, between, eq, lte } from "drizzle-orm";
import type { PenaltyEventSource, PenaltyLevel, PenaltyState } from "../../domain/index.js";
import type { PaddockDatabase } from "../connection.js";
import { penaltyEvents, players } from "../schema.js";

/** Disciplinary state of a Player. Staff and the Player may see it; public embeds must not. */
export interface PlayerPenalty {
  playerId: number;
  discordUserId: string;
  state: PenaltyState;
}

export function findPlayerPenalty(
  db: PaddockDatabase,
  playerId: number,
): PlayerPenalty | undefined {
  const row = db.select().from(players).where(eq(players.id, playerId)).get();
  return row && toPlayerPenalty(row);
}

/** Players at levels 1 to 4 whose last penalty event is at or before `cutoff`. */
export function listDecayCandidates(db: PaddockDatabase, cutoff: number): PlayerPenalty[] {
  return db
    .select()
    .from(players)
    .where(and(between(players.penaltyLevel, 1, 4), lte(players.lastPenaltyEventAt, cutoff)))
    .all()
    .map(toPlayerPenalty);
}

/** Saves the new state together with its entry in the penalty history. */
export function savePenaltyChange(
  db: PaddockDatabase,
  before: PlayerPenalty,
  after: PenaltyState,
  event: { source: PenaltyEventSource; reason: string | null },
  now: number,
): void {
  db.update(players)
    .set({
      penaltyLevel: after.level,
      restrictedUntil: after.restrictedUntil,
      lastPenaltyEventAt: after.lastEventAt,
    })
    .where(eq(players.id, before.playerId))
    .run();
  db.insert(penaltyEvents)
    .values({
      playerId: before.playerId,
      ...event,
      delta: after.level - before.state.level,
      levelAfter: after.level,
      createdAt: now,
    })
    .run();
}

function toPlayerPenalty(row: typeof players.$inferSelect): PlayerPenalty {
  return {
    playerId: row.id,
    discordUserId: row.discordUserId,
    state: {
      // savePenaltyChange is the only writer of this column.
      level: row.penaltyLevel as PenaltyLevel,
      restrictedUntil: row.restrictedUntil,
      lastEventAt: row.lastPenaltyEventAt,
    },
  };
}
