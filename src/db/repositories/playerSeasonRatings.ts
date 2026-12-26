import type { PaddockDatabase } from "../connection.js";
import { playerSeasonRatings } from "../schema.js";

export function insertSeasonRating(
  db: PaddockDatabase,
  rating: { playerId: number; seasonId: number; mu: number; sigma: number; mmr: number },
): void {
  db.insert(playerSeasonRatings)
    .values({ ...rating, peakMmr: rating.mmr })
    .run();
}
