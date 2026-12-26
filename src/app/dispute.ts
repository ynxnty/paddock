import {
  countProofs,
  type DatabaseHandle,
  enqueueEffect,
  findSession,
  listParticipants,
  type PaddockDatabase,
  runImmediateTransaction,
  type SessionParticipant,
  saveSubmissionTable,
} from "../db/index.js";
import {
  type DisputeResolution,
  formatPlayerId,
  parseStandings,
  type SessionState,
  type StandingsProblems,
  SUBMITTING_MS,
  type SubmissionEntry,
} from "../domain/index.js";
import {
  act,
  cancelSession,
  disputeSession,
  enterState,
  type ParticipationDenial,
} from "./sessionActions.js";
import { completeSession } from "./submission.js";

const DISPUTABLE_STATES: readonly SessionState[] = ["RACING", "SUBMITTING"];

export type DisputeCheck = ParticipationDenial | { outcome: "allowed" };
export type FileDisputeResult = ParticipationDenial | { outcome: "disputed" };

export interface StaffResolution {
  sessionId: number;
  action: DisputeResolution;
  /** The final table as typed by Staff. Only read by `finalize`. */
  ranks: string | null;
  staffDiscordId: string;
}

type FinalizeDenial =
  | { outcome: "ranks_required" | "no_proof" }
  | { outcome: "invalid_ranks"; problems: StandingsProblems };

export type ResolveDisputeResult =
  | FinalizeDenial
  | { outcome: "resolved" | "not_found" }
  | { outcome: "not_disputed"; state: SessionState };

/** Whether to open the dispute modal for this Player. Changes nothing by itself. */
export function checkDispute(
  handle: DatabaseHandle,
  sessionId: number,
  discordUserId: string,
  now: number = Date.now(),
): DisputeCheck {
  return act(handle, sessionId, discordUserId, DISPUTABLE_STATES, now, () => ({
    outcome: "allowed",
  }));
}

/** A single participant is enough to stop the Session until Staff resolve it. */
export function fileDispute(
  handle: DatabaseHandle,
  sessionId: number,
  discordUserId: string,
  reason: string,
  now: number = Date.now(),
): FileDisputeResult {
  return act(handle, sessionId, discordUserId, DISPUTABLE_STATES, now, ({ db, session }) => {
    disputeSession(db, session, `<@${discordUserId}> が異議を申し立てた`, now, reason);
    return { outcome: "disputed" };
  });
}

/** `/admin session-resolve`: settles a DISPUTED Session, and leaves an audit log entry. */
export function resolveDispute(
  { sqlite, db }: DatabaseHandle,
  { sessionId, action, ranks, staffDiscordId }: StaffResolution,
  now: number = Date.now(),
): ResolveDisputeResult {
  return runImmediateTransaction(sqlite, () => {
    const session = findSession(db, sessionId);
    if (session === undefined) {
      return { outcome: "not_found" };
    }
    if (session.state !== "DISPUTED") {
      return { outcome: "not_disputed", state: session.state };
    }
    const participants = listParticipants(db, sessionId);
    let summary: string;
    switch (action) {
      case "finalize": {
        const table = readFinalTable(db, sessionId, participants, ranks);
        if ("outcome" in table) {
          return table;
        }
        saveSubmissionTable(db, sessionId, table);
        completeSession(db, sessionId, now);
        summary = `の結果を確定しました（finalize）。\n${formatTable(table)}`;
        break;
      }
      case "reopen":
        saveSubmissionTable(
          db,
          sessionId,
          participants.map((entry) => ({ ...entry, approvedAt: null })),
        );
        enterState(db, sessionId, "SUBMITTING", now + SUBMITTING_MS, now);
        summary = "を結果提出に差し戻しました（reopen）。";
        break;
      case "void":
        cancelSession(db, sessionId, now);
        summary = "を無効にしました（void）。";
        break;
    }
    const content = `[監査] <@${staffDiscordId}> がSession #${sessionId} ${summary}`;
    enqueueEffect(db, { type: "notify_admin_log", content }, now);
    return { outcome: "resolved" };
  });
}

function readFinalTable(
  db: PaddockDatabase,
  sessionId: number,
  participants: readonly SessionParticipant[],
  ranks: string | null,
): SubmissionEntry[] | FinalizeDenial {
  if (countProofs(db, sessionId) === 0) {
    return { outcome: "no_proof" };
  }
  if (ranks === null) {
    return { outcome: "ranks_required" };
  }
  const parsed = parseStandings(
    ranks,
    participants.map((entry) => entry.playerId),
  );
  return "table" in parsed ? parsed.table : { outcome: "invalid_ranks", problems: parsed.problems };
}

function formatTable(table: readonly SubmissionEntry[]): string {
  return table
    .map(({ playerId, declaredRank }) => {
      const result = declaredRank === null ? "DNF" : `${declaredRank}位`;
      return `${result} ${formatPlayerId(playerId)}`;
    })
    .join("、");
}
