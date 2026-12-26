import { and, eq } from "drizzle-orm";
import type { PaddockDatabase } from "../connection.js";
import { playerSeasonRatings } from "../schema.js";

export type SeasonRating = typeof playerSeasonRatings.$inferSelect;

export function insertSeasonRating(
  db: PaddockDatabase,
  rating: { playerId: number; seasonId: number; mu: number; sigma: number; mmr: number },
): void {
  db.insert(playerSeasonRatings)
    .values({ ...rating, peakMmr: rating.mmr })
    .run();
}

export function findSeasonRating(
  db: PaddockDatabase,
  playerId: number,
  seasonId: number,
): SeasonRating | undefined {
  return db.select().from(playerSeasonRatings).where(isRatingOf(playerId, seasonId)).get();
}

export function saveSeasonRating(
  db: PaddockDatabase,
  { playerId, seasonId, ...rating }: SeasonRating,
): void {
  db.update(playerSeasonRatings).set(rating).where(isRatingOf(playerId, seasonId)).run();
}

function isRatingOf(playerId: number, seasonId: number) {
  return and(
    eq(playerSeasonRatings.playerId, playerId),
    eq(playerSeasonRatings.seasonId, seasonId),
  );
}
