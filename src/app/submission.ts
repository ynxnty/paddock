import {
  clearDnfVotes,
  countDnfVotes,
  countProofs,
  type DatabaseHandle,
  enqueueEffect,
  findSeasonRating,
  findSession,
  findSessionIdByThread,
  insertProof,
  listParticipants,
  markSessionCompleted,
  type PaddockDatabase,
  saveApproval,
  saveFinalResult,
  saveSeasonRating,
  saveSubmissionTable,
  toggleDnfVote,
} from "../db/index.js";
import {
  assessSubmission,
  COMPLETED_THREAD_GRACE_MS,
  calculateMmrFromMu,
  type DeclaredResult,
  findImageProblem,
  hasMajority,
  type ProofImage,
  rankFinalStandings,
  rateStandings,
  reviseResult,
  type SubmissionStatus,
  tallyApprovals,
  tallyVotes,
  type VoteTally,
} from "../domain/index.js";
import { recordViolation } from "./penalties.js";
import {
  type Action,
  act,
  disputeSession,
  enterState,
  type ParticipationDenial,
  refreshMessage,
  repostMessage,
} from "./sessionActions.js";

export type DeclareRankResult =
  ParticipationDenial | { outcome: "declared" | "unchanged" | "invalid" };

export type ProposeDnfResult =
  | ParticipationDenial
  | ({ outcome: "recorded" | "withdrawn" } & VoteTally)
  | { outcome: "marked" | "already_dnf" | "unknown_player" }
  /** Too few finishers are left, so the Session went to Staff. */
  | { outcome: "disputed" };

export type SubmitProofResult =
  | ParticipationDenial
  | { outcome: "submitted"; sessionId: number }
  | { outcome: "invalid_image" | "image_too_large" | "not_a_session_thread" };

export type ApproveResultsResult =
  | ParticipationDenial
  | ({ outcome: "approved" } & VoteTally)
  | { outcome: "completed" | "already_approved" | "not_ready" | "is_dnf" };

/** Sets the Player's own rank, which also lifts a DNF that others gave them. */
export function declareRank(
  handle: DatabaseHandle,
  sessionId: number,
  discordUserId: string,
  rank: number,
  now: number = Date.now(),
): DeclareRankResult {
  return act(handle, sessionId, discordUserId, ["SUBMITTING"], now, (action) => {
    const { participants, actor } = action;
    if (!Number.isInteger(rank) || rank < 1 || rank > participants.length) {
      return { outcome: "invalid" };
    }
    const status = saveResult(action, actor.playerId, { declaredRank: rank, isDnf: false });
    return { outcome: status === null ? "unchanged" : "declared" };
  });
}

/** Marks a Player as DNF at once for the Host and for the Player themselves, or casts a vote. */
export function proposeDnf(
  handle: DatabaseHandle,
  sessionId: number,
  discordUserId: string,
  targetPlayerId: number,
  now: number = Date.now(),
): ProposeDnfResult {
  return act(handle, sessionId, discordUserId, ["SUBMITTING"], now, (action) => {
    const { db, participants, actor, isHost } = action;
    const target = participants.find((entry) => entry.playerId === targetPlayerId);
    if (target === undefined) {
      return { outcome: "unknown_player" };
    }
    if (target.isDnf) {
      return { outcome: "already_dnf" };
    }
    if (!isHost && actor !== target) {
      const vote = { sessionId, targetPlayerId, voterPlayerId: actor.playerId };
      const supports = toggleDnfVote(db, vote);
      const votes = countDnfVotes(db, sessionId).get(targetPlayerId) ?? 0;
      const tally = tallyVotes(votes, participants.length);
      if (!hasMajority(tally)) {
        refreshMessage(db, sessionId, now);
        return { outcome: supports ? "recorded" : "withdrawn", ...tally };
      }
    }
    const status = saveResult(action, targetPlayerId, { declaredRank: null, isDnf: true });
    return { outcome: status === "too_many_dnfs" ? "disputed" : "marked" };
  });
}

/** `/session proof`: records the image for the Session whose thread the command was used in. */
export function submitProof(
  handle: DatabaseHandle,
  threadId: string,
  discordUserId: string,
  image: ProofImage,
  now: number = Date.now(),
): SubmitProofResult {
  const sessionId = findSessionIdByThread(handle.db, threadId);
  if (sessionId === undefined) {
    return { outcome: "not_a_session_thread" };
  }
  // Staff may still need the image to settle a dispute, which cannot be finalized without one.
  return act(handle, sessionId, discordUserId, ["SUBMITTING", "DISPUTED"], now, (action) => {
    const { db, session, participants, actor } = action;
    const problem = findImageProblem(image);
    if (problem !== null) {
      return { outcome: problem };
    }
    const proof = { sessionId, submittedByPlayerId: actor.playerId, attachmentUrl: image.url };
    const proofId = insertProof(db, proof, now);
    enqueueEffect(db, { type: "archive_proof", proofId }, now);
    const proofCount = countProofs(db, sessionId);
    const completesTable =
      proofCount === 1 && assessSubmission(participants, proofCount) === "approvable";
    if (session.state === "SUBMITTING" && completesTable) {
      callForApproval(action);
    } else {
      refreshMessage(db, sessionId, now);
    }
    return { outcome: "submitted", sessionId };
  });
}

/** Records the Player's Submission Approval. The one that reaches the quorum settles the Session. */
export function approveResults(
  handle: DatabaseHandle,
  sessionId: number,
  discordUserId: string,
  now: number = Date.now(),
): ApproveResultsResult {
  return act(handle, sessionId, discordUserId, ["SUBMITTING"], now, (action) => {
    const { db, participants, actor } = action;
    if (actor.isDnf) {
      return { outcome: "is_dnf" };
    }
    if (actor.approvedAt !== null) {
      return { outcome: "already_approved" };
    }
    const proofCount = countProofs(db, sessionId);
    if (assessSubmission(participants, proofCount) !== "approvable") {
      return { outcome: "not_ready" };
    }
    saveApproval(db, sessionId, actor.playerId, now);
    const table = listParticipants(db, sessionId);
    if (assessSubmission(table, proofCount) === "approved") {
      completeSession(db, sessionId, now);
      return { outcome: "completed" };
    }
    refreshMessage(db, sessionId, now);
    return { outcome: "approved", ...tallyApprovals(table) };
  });
}

/**
 * Settles the Session with its saved table: ratings, wins, and a Penalty Level for every DNF. Call
 * inside a transaction. Throws unless results are still open, so that it can only happen once.
 */
export function completeSession(db: PaddockDatabase, id: number, now: number): void {
  const session = findSession(db, id);
  if (session?.state !== "SUBMITTING" && session?.state !== "DISPUTED") {
    throw new Error(`Session ${id} cannot be completed from ${session?.state}`);
  }
  const { seasonId } = session;
  const standings = rankFinalStandings(listParticipants(db, id)).map((entry) => {
    const rating = findSeasonRating(db, entry.playerId, seasonId);
    if (rating === undefined) {
      throw new Error(`Player ${entry.playerId} has no rating in Season ${seasonId}`);
    }
    return { ...rating, ...entry };
  });
  for (const { rank, isDnf, mmr: mmrBefore, ...rating } of rateStandings(standings)) {
    const { playerId } = rating;
    const mmr = calculateMmrFromMu(rating.mu);
    saveSeasonRating(db, {
      ...rating,
      mmr,
      peakMmr: Math.max(rating.peakMmr, mmr),
      wins: rating.wins + (rank === 1 ? 1 : 0),
      lastRacedAt: now,
    });
    saveFinalResult(db, id, playerId, { finalRank: rank, mmrBefore, mmrAfter: mmr });
    if (isDnf) {
      recordViolation(db, playerId, "dnf", now);
    }
  }
  markSessionCompleted(db, id, now);
  enterState(db, id, "COMPLETED", now + COMPLETED_THREAD_GRACE_MS, now);
}

/** Saves one Player's result and voids all approvals. Null if nothing changed. */
function saveResult(
  action: Action,
  playerId: number,
  result: DeclaredResult,
): SubmissionStatus | null {
  const { db, session, participants, now } = action;
  const table = reviseResult(participants, playerId, result);
  if (table === null) {
    return null;
  }
  saveSubmissionTable(db, session.id, table);
  // Otherwise a single further vote could undo what the Player declares.
  clearDnfVotes(db, session.id, playerId);
  const status = assessSubmission(table, countProofs(db, session.id));
  switch (status) {
    case "too_many_dnfs":
      if (result.isDnf) {
        disputeSession(db, session, "完走者が承認に必要な人数を下回った", now);
      } else {
        // Staff reopened the Session, and the Players are still lifting wrong DNFs.
        refreshMessage(db, session.id, now);
      }
      break;
    case "approvable":
      callForApproval(action);
      break;
    default:
      refreshMessage(db, session.id, now);
  }
  return status;
}

/** Everyone has to look at the table once more, including those who approved an earlier one. */
function callForApproval({ db, session, now }: Action): void {
  repostMessage(db, session.id, now);
}
