import {
  countQueueEntries,
  type DatabaseHandle,
  deleteQueueEntries,
  enqueueEffect,
  findActiveSessionId,
  findPlayer,
  findPlayerPenalty,
  findQueueCooldown,
  findRotationSlot,
  findSession,
  getActiveSeasonId,
  insertQueueEntry,
  insertSession,
  isQueued,
  listExpiredSessions,
  listParticipants,
  listQueue,
  listThreadsToDelete,
  markReady,
  markThreadDeletionQueued,
  type PaddockDatabase,
  runImmediateTransaction,
  type SessionRecord,
  saveQueueCooldown,
  saveSessionState,
} from "../db/index.js";
import {
  CANCELLED_THREAD_GRACE_MS,
  findQueueBlock,
  isQueueRestricted,
  type PenaltyLevel,
  QUEUE_COOLDOWN_MS,
  READY_CHECK_MS,
  resolveReadyCheck,
} from "../domain/index.js";
import { advanceMapRotation } from "./rotation.js";
import { startHostVote } from "./sessionProgress.js";
import { hasSessionMessage } from "./sessionThread.js";

export type JoinQueueResult =
  | { outcome: "joined"; waitingCount: number }
  | { outcome: "matched"; sessionId: number }
  | { outcome: "already_queued" }
  | { outcome: "not_registered" }
  | { outcome: "restricted"; level: PenaltyLevel; restrictedUntil: number | null }
  | { outcome: "cooldown"; until: number }
  | { outcome: "in_session"; sessionId: number };

export interface LeaveQueueResult {
  outcome: "left" | "not_queued";
}

export type ConfirmReadyResult =
  | { outcome: "confirmed"; readyCount: number; playerCount: number }
  | { outcome: "already_confirmed" }
  | { outcome: "not_participant" }
  /** The READY_CHECK is over, or the Session does not exist. */
  | { outcome: "closed" };

/** Adds the Player to the Match Queue, and starts a Session if that completes one. */
export function joinQueue(
  handle: DatabaseHandle,
  sessionPlayerCount: number,
  discordUserId: string,
  now: number = Date.now(),
): JoinQueueResult {
  const { db } = handle;
  return runImmediateTransaction(handle.sqlite, () => {
    const playerId = findPlayer(db, discordUserId)?.id;
    const penalty = playerId === undefined ? undefined : findPlayerPenalty(db, playerId)?.state;
    if (playerId === undefined || penalty === undefined) {
      return { outcome: "not_registered" };
    }
    const cooldownUntil = findQueueCooldown(db, playerId);
    const activeSessionId = findActiveSessionId(db, playerId);
    const block = findQueueBlock(
      { penalty, cooldownUntil, inActiveSession: activeSessionId !== undefined },
      now,
    );
    if (block === "restricted") {
      const { level, restrictedUntil } = penalty;
      return { outcome: "restricted", level, restrictedUntil };
    }
    if (block === "cooldown" && cooldownUntil !== null) {
      return { outcome: "cooldown", until: cooldownUntil };
    }
    if (activeSessionId !== undefined) {
      return { outcome: "in_session", sessionId: activeSessionId };
    }
    if (isQueued(db, playerId)) {
      return { outcome: "already_queued" };
    }

    insertQueueEntry(db, playerId, false, now);
    startSessions(handle, sessionPlayerCount, now);
    refreshQueuePanel(db, now);
    const sessionId = findActiveSessionId(db, playerId);
    return sessionId === undefined
      ? { outcome: "joined", waitingCount: countQueueEntries(db) }
      : { outcome: "matched", sessionId };
  });
}

export function leaveQueue(
  { sqlite, db }: DatabaseHandle,
  discordUserId: string,
  now: number = Date.now(),
): LeaveQueueResult {
  return runImmediateTransaction(sqlite, () => {
    const player = findPlayer(db, discordUserId);
    if (player === undefined || deleteQueueEntries(db, [player.id]) === 0) {
      return { outcome: "not_queued" };
    }
    refreshQueuePanel(db, now);
    return { outcome: "left" };
  });
}

/** Records one confirmation, and moves the Session to HOST_VOTE when it was the last one. */
export function confirmReady(
  { sqlite, db }: DatabaseHandle,
  sessionId: number,
  discordUserId: string,
  now: number = Date.now(),
): ConfirmReadyResult {
  return runImmediateTransaction(sqlite, () => {
    const session = findSession(db, sessionId);
    if (session?.state !== "READY_CHECK" || readyCheckStatus(db, session, now) === "timed_out") {
      return { outcome: "closed" };
    }
    const participants = listParticipants(db, sessionId);
    const participant = participants.find((entry) => entry.discordUserId === discordUserId);
    if (participant === undefined) {
      return { outcome: "not_participant" };
    }
    if (participant.readyAt !== null) {
      return { outcome: "already_confirmed" };
    }
    markReady(db, sessionId, participant.playerId, now);
    if (readyCheckStatus(db, session, now) === "confirmed") {
      startHostVote(db, sessionId, now);
    } else {
      enqueueEffect(db, { type: "sync_session_thread", sessionId }, now);
    }
    const readyCount = participants.filter((entry) => entry.readyAt !== null).length + 1;
    return { outcome: "confirmed", readyCount, playerCount: participants.length };
  });
}

/**
 * Polling task: cancels overdue READY_CHECKs, matches whoever is waiting, and deletes the threads
 * of finished Sessions.
 */
export function advanceMatchmaking(
  handle: DatabaseHandle,
  sessionPlayerCount: number,
  now: number = Date.now(),
): void {
  const { sqlite, db } = handle;
  runImmediateTransaction(sqlite, () => {
    const expired = listExpiredSessions(db, "READY_CHECK", now);
    for (const session of expired) {
      cancelReadyCheck(db, session, now);
    }
    if (startSessions(handle, sessionPlayerCount, now) || expired.length > 0) {
      refreshQueuePanel(db, now);
    }
    for (const { sessionId, threadId } of listThreadsToDelete(db, now)) {
      markThreadDeletionQueued(db, sessionId, now);
      enqueueEffect(db, { type: "delete_thread", threadId }, now);
    }
  });
}

function readyCheckStatus(db: PaddockDatabase, session: SessionRecord, now: number) {
  const allReady = listParticipants(db, session.id).every((entry) => entry.readyAt !== null);
  return resolveReadyCheck({ allReady, expiresAt: session.expiresAt ?? now }, now);
}

/**
 * Confirmed Players go back to the front of the Match Queue; the others get a Queue Cooldown. If
 * Discord was unreachable and nobody could confirm, everyone goes back.
 */
function cancelReadyCheck(db: PaddockDatabase, session: SessionRecord, now: number): void {
  saveSessionState(db, session.id, "CANCELLED", now + CANCELLED_THREAD_GRACE_MS);
  const couldConfirm = hasSessionMessage(db, session.id);
  const participants = listParticipants(db, session.id).sort(
    (left, right) => (left.readyAt ?? 0) - (right.readyAt ?? 0),
  );
  for (const { playerId, readyAt } of participants) {
    if (readyAt !== null || !couldConfirm) {
      insertQueueEntry(db, playerId, true, now);
    } else {
      saveQueueCooldown(db, playerId, now + QUEUE_COOLDOWN_MS);
    }
  }
  enqueueEffect(db, { type: "sync_session_thread", sessionId: session.id }, now);
}

/** Starts as many Sessions as the Match Queue can fill. Returns whether the queue changed. */
function startSessions(handle: DatabaseHandle, sessionPlayerCount: number, now: number): boolean {
  const { db } = handle;
  let changed = removeRestrictedPlayers(db, now);
  let waiting = listQueue(db);
  while (waiting.length >= sessionPlayerCount) {
    startSession(handle, waiting.slice(0, sessionPlayerCount), now);
    waiting = waiting.slice(sessionPlayerCount);
    changed = true;
  }
  return changed;
}

function startSession(handle: DatabaseHandle, playerIds: number[], now: number): void {
  const { db } = handle;
  // The polling worker may not have reached this week's rollover yet.
  advanceMapRotation(handle, now);
  const rotation = findRotationSlot(db, "current");
  if (rotation === undefined) {
    throw new Error("No Map Rotation exists for the current week");
  }
  deleteQueueEntries(db, playerIds);
  const sessionId = insertSession(
    db,
    {
      seasonId: getActiveSeasonId(db),
      courseIds: rotation.courseIds,
      playerIds,
      expiresAt: now + READY_CHECK_MS,
    },
    now,
  );
  enqueueEffect(db, { type: "sync_session_thread", sessionId }, now);
}

/** Players can be restricted while they wait, for example by Staff. */
function removeRestrictedPlayers(db: PaddockDatabase, now: number): boolean {
  let removed = false;
  for (const playerId of listQueue(db)) {
    const player = findPlayerPenalty(db, playerId);
    if (player !== undefined && isQueueRestricted(player.state, now)) {
      deleteQueueEntries(db, [playerId]);
      const content = "Queue Restrictionが適用されたため、Match Queueから外れました。";
      enqueueEffect(db, { type: "notify_user", discordUserId: player.discordUserId, content }, now);
      removed = true;
    }
  }
  return removed;
}

function refreshQueuePanel(db: PaddockDatabase, now: number): void {
  enqueueEffect(db, { type: "update_embed", panelKey: "queue" }, now);
}
