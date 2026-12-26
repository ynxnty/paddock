import { and, eq } from "drizzle-orm";
import type { PaddockDatabase } from "../connection.js";
import { playerSeasonRatings, players, seasons } from "../schema.js";

export interface PlayerIdentity {
  id: number;
  ign: string;
}

/** The publicly visible part of a Player. Disciplinary columns must never be added here. */
export interface PublicPlayerProfile extends PlayerIdentity {
  mmr: number;
  peakMmr: number;
  lastRacedAt: number | null;
  wins: number;
}

const identityColumns = { id: players.id, ign: players.ign };

export function findPlayer(db: PaddockDatabase, discordUserId: string): PlayerIdentity | undefined {
  return db
    .select(identityColumns)
    .from(players)
    .where(eq(players.discordUserId, discordUserId))
    .get();
}

export function findPlayerById(db: PaddockDatabase, id: number): PlayerIdentity | undefined {
  return db.select(identityColumns).from(players).where(eq(players.id, id)).get();
}

export function insertPlayer(
  db: PaddockDatabase,
  player: { discordUserId: string; ign: string },
  now: number,
): PlayerIdentity {
  return db
    .insert(players)
    .values({ ...player, createdAt: now })
    .returning(identityColumns)
    .get();
}

/** Returns undefined when the Discord user is not a Player. */
export function updateIgn(
  db: PaddockDatabase,
  discordUserId: string,
  ign: string,
): PlayerIdentity | undefined {
  return db
    .update(players)
    .set({ ign })
    .where(eq(players.discordUserId, discordUserId))
    .returning(identityColumns)
    .get();
}

export function findQueueCooldown(db: PaddockDatabase, playerId: number): number | null {
  const row = db
    .select({ until: players.queueCooldownUntil })
    .from(players)
    .where(eq(players.id, playerId))
    .get();
  return row?.until ?? null;
}

export function saveQueueCooldown(db: PaddockDatabase, playerId: number, until: number): void {
  db.update(players).set({ queueCooldownUntil: until }).where(eq(players.id, playerId)).run();
}

/** Combines the Player with their rating in the active Season. */
export function findPublicPlayerProfile(
  db: PaddockDatabase,
  discordUserId: string,
): PublicPlayerProfile | undefined {
  return db
    .select({
      ...identityColumns,
      mmr: playerSeasonRatings.mmr,
      peakMmr: playerSeasonRatings.peakMmr,
      lastRacedAt: playerSeasonRatings.lastRacedAt,
      wins: playerSeasonRatings.wins,
    })
    .from(players)
    .innerJoin(playerSeasonRatings, eq(playerSeasonRatings.playerId, players.id))
    .innerJoin(
      seasons,
      and(eq(seasons.id, playerSeasonRatings.seasonId), eq(seasons.isActive, true)),
    )
    .where(eq(players.discordUserId, discordUserId))
    .get();
}
