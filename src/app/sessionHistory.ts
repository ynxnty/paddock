import {
  type CompletedSession,
  type DatabaseHandle,
  findPlayer,
  findPlayerById,
  listCompletedSessions,
  listParticipants,
  type PaddockDatabase,
  type PlayerIdentity,
  type SessionParticipant,
} from "../db/index.js";
import { formatPlayerId } from "../domain/index.js";
import type { MmrChange } from "./ports.js";

const MAX_HISTORY_SESSIONS = 5;

export interface HistoryEntry {
  playerId: string;
  discordUserId: string;
  ign: string;
  /** Null for a DNF. */
  rank: number | null;
  mmr: MmrChange;
}

/** One completed Session in the history of `player`. */
export interface HistoryPage {
  player: PlayerIdentity & { playerId: string };
  /** Counted from 0, the latest Session. */
  pageIndex: number;
  pageCount: number;
  /** The standings are in finishing order, with DNFs last. */
  session: CompletedSession & { standings: HistoryEntry[] };
}

export type SessionHistoryResult =
  ({ outcome: "page" } & HistoryPage) | { outcome: "no_sessions" } | { outcome: "not_registered" };

/** `/session history`: starts at the latest completed Session. */
export function findSessionHistory(
  { db }: DatabaseHandle,
  discordUserId: string,
): SessionHistoryResult {
  return readPage(db, findPlayer(db, discordUserId), 0);
}

/** An index outside the history leads to the nearest page. */
export function turnHistoryPage(
  { db }: DatabaseHandle,
  playerId: number,
  pageIndex: number,
): SessionHistoryResult {
  return readPage(db, findPlayerById(db, playerId), pageIndex);
}

function readPage(
  db: PaddockDatabase,
  player: PlayerIdentity | undefined,
  requestedIndex: number,
): SessionHistoryResult {
  if (player === undefined) {
    return { outcome: "not_registered" };
  }
  const sessions = listCompletedSessions(db, player.id, MAX_HISTORY_SESSIONS);
  const pageIndex = Math.max(0, Math.min(requestedIndex, sessions.length - 1));
  const session = sessions[pageIndex];
  if (session === undefined) {
    return { outcome: "no_sessions" };
  }
  return {
    outcome: "page",
    player: { ...player, playerId: formatPlayerId(player.id) },
    pageIndex,
    pageCount: sessions.length,
    session: { ...session, standings: readStandings(db, session.id) },
  };
}

function readStandings(db: PaddockDatabase, sessionId: number): HistoryEntry[] {
  return listParticipants(db, sessionId)
    .map((participant) => ({ participant, ...readFinalResult(sessionId, participant) }))
    .toSorted((a, b) => a.finalRank - b.finalRank)
    .map(({ participant, finalRank, mmr }) => ({
      playerId: formatPlayerId(participant.playerId),
      discordUserId: participant.discordUserId,
      ign: participant.ign,
      // DNFs are saved with the place after the last finisher, which nobody actually took.
      rank: participant.isDnf ? null : finalRank,
      mmr,
    }));
}

function readFinalResult(
  sessionId: number,
  { playerId, finalRank, mmrBefore, mmrAfter }: SessionParticipant,
): { finalRank: number; mmr: MmrChange } {
  if (finalRank === null || mmrBefore === null || mmrAfter === null) {
    throw new Error(`Completed Session ${sessionId} has no final result for Player ${playerId}`);
  }
  return { finalRank, mmr: { before: mmrBefore, after: mmrAfter } };
}
