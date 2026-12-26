import {
  type DatabaseHandle,
  enqueueEffect,
  findPlayer,
  findPublicPlayerProfile,
  getActiveSeasonId,
  insertPlayer,
  insertSeasonRating,
  runImmediateTransaction,
  updateIgn,
} from "../db/index.js";
import {
  DEFAULT_MU,
  DEFAULT_SIGMA,
  formatPlayerId,
  INITIAL_MMR,
  normalizeIgn,
} from "../domain/index.js";

export type RegisterPlayerResult =
  | { outcome: "registered"; playerId: string; ign: string; mmr: number }
  | { outcome: "already_registered"; playerId: string; ign: string }
  | { outcome: "invalid_ign" };

export type UpdateIgnResult =
  | { outcome: "updated"; playerId: string; ign: string }
  | { outcome: "not_registered" }
  | { outcome: "invalid_ign" };

/** Everything `/status` may show. Disciplinary state is deliberately absent (INV-PLAYER-02). */
export interface PlayerStatus {
  playerId: string;
  ign: string;
  mmr: number;
  peakMmr: number;
  lastRacedAt: number | null;
  wins: number;
}

export function registerPlayer(
  { sqlite, db }: DatabaseHandle,
  discordUserId: string,
  ignInput: string,
  now: number = Date.now(),
): RegisterPlayerResult {
  const ign = normalizeIgn(ignInput);
  if (ign === null) {
    return { outcome: "invalid_ign" };
  }
  return runImmediateTransaction(sqlite, () => {
    const existing = findPlayer(db, discordUserId);
    if (existing !== undefined) {
      return {
        outcome: "already_registered",
        playerId: formatPlayerId(existing.id),
        ign: existing.ign,
      };
    }
    const player = insertPlayer(db, { discordUserId, ign }, now);
    insertSeasonRating(db, {
      playerId: player.id,
      seasonId: getActiveSeasonId(db),
      mu: DEFAULT_MU,
      sigma: DEFAULT_SIGMA,
      mmr: INITIAL_MMR,
    });
    return { outcome: "registered", playerId: formatPlayerId(player.id), ign, mmr: INITIAL_MMR };
  });
}

export function updatePlayerIgn(
  { sqlite, db }: DatabaseHandle,
  discordUserId: string,
  ignInput: string,
  now: number = Date.now(),
): UpdateIgnResult {
  const ign = normalizeIgn(ignInput);
  if (ign === null) {
    return { outcome: "invalid_ign" };
  }
  const player = runImmediateTransaction(sqlite, () => {
    const updated = updateIgn(db, discordUserId, ign);
    if (updated !== undefined) {
      // The TA ranking panel lists Players by IGN.
      enqueueEffect(db, { type: "update_embed", panelKey: "ta_ranking" }, now);
    }
    return updated;
  });
  return player === undefined
    ? { outcome: "not_registered" }
    : { outcome: "updated", playerId: formatPlayerId(player.id), ign: player.ign };
}

export function getPlayerStatus(
  { db }: DatabaseHandle,
  discordUserId: string,
): PlayerStatus | undefined {
  const profile = findPublicPlayerProfile(db, discordUserId);
  if (profile === undefined) {
    return undefined;
  }
  const { id, ...stats } = profile;
  return { playerId: formatPlayerId(id), ...stats };
}
