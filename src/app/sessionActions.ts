import {
  type DatabaseHandle,
  enqueueEffect,
  findSession,
  listParticipants,
  type PaddockDatabase,
  runImmediateTransaction,
  type SessionParticipant,
  type SessionRecord,
  saveSelectedCourse,
  saveSessionState,
} from "../db/index.js";
import {
  CANCELLED_THREAD_GRACE_MS,
  MINUTE_MS,
  RACING_MS,
  ROOM_SETUP_MS,
  type SessionState,
  SUBMITTING_MS,
  selectCourse,
} from "../domain/index.js";
import { recordViolation } from "./penalties.js";
import { wasShownSince } from "./sessionThread.js";

export type ParticipationDenial =
  | { outcome: "not_participant" }
  /** The Session has left the states that allow this, or does not exist. */
  | { outcome: "closed" };

export interface Action {
  db: PaddockDatabase;
  session: SessionRecord;
  participants: SessionParticipant[];
  /** The Player who acts. */
  actor: SessionParticipant;
  isHost: boolean;
  now: number;
}

/**
 * Runs `perform` in one transaction if the Player takes part and the Session is in one of `states`.
 * An overdue Session times out first, so that nobody acts in a state that has already ended.
 */
export function act<T>(
  { sqlite, db }: DatabaseHandle,
  sessionId: number,
  discordUserId: string,
  states: readonly SessionState[],
  now: number,
  perform: (action: Action) => T,
): T | ParticipationDenial {
  return runImmediateTransaction(sqlite, () => {
    const found = findSession(db, sessionId);
    if (found?.expiresAt != null && found.expiresAt <= now) {
      timeOut(db, found, now);
    }
    const session = findSession(db, sessionId);
    if (session === undefined || !states.includes(session.state)) {
      return { outcome: "closed" };
    }
    const participants = listParticipants(db, sessionId);
    const actor = participants.find((entry) => entry.discordUserId === discordUserId);
    if (actor === undefined) {
      return { outcome: "not_participant" };
    }
    const isHost = actor.playerId === session.hostPlayerId;
    return perform({ db, session, participants, actor, isHost, now });
  });
}

/** Moves on a Session whose current state has run out of time. */
export function timeOut(db: PaddockDatabase, session: SessionRecord, now: number): void {
  switch (session.state) {
    case "HOST_VOTE":
      startRoomSetup(db, session, now);
      break;
    case "ROOM_SETUP": {
      const startedAt = requireDeadline(session) - ROOM_SETUP_MS;
      // While Discord was unreachable, the Host could not know that it was their turn.
      if (session.hostPlayerId !== null && wasShownSince(db, session.id, startedAt)) {
        recordViolation(db, session.hostPlayerId, "room_timeout", now);
      }
      cancelSession(db, session.id, now);
      break;
    }
    case "RACING": {
      const cause = `レース開始から${RACING_MS / MINUTE_MS}分以内に終了しなかった`;
      disputeSession(db, session, cause, now);
      break;
    }
    case "SUBMITTING": {
      const cause = `結果提出の開始から${SUBMITTING_MS / MINUTE_MS}分以内に結果が確定しなかった`;
      disputeSession(db, session, cause, now);
      break;
    }
    default:
      // Other states time out elsewhere, or not at all.
      break;
  }
}

export function startRoomSetup(db: PaddockDatabase, session: SessionRecord, now: number): void {
  const votes = listParticipants(db, session.id).map((entry) => entry.votedCourseId);
  saveSelectedCourse(db, session.id, selectCourse(session.courseIds, votes, Math.random));
  enterState(db, session.id, "ROOM_SETUP", now + ROOM_SETUP_MS, now);
}

export function cancelSession(db: PaddockDatabase, sessionId: number, now: number): void {
  enterState(db, sessionId, "CANCELLED", now + CANCELLED_THREAD_GRACE_MS, now);
}

/**
 * Hands the Session over to Staff. `cause` completes the sentence "〜ため、DISPUTEDになりました".
 * `reason` is what a Player wrote about it.
 */
export function disputeSession(
  db: PaddockDatabase,
  { id, threadId }: SessionRecord,
  cause: string,
  now: number,
  reason?: string,
): void {
  enterState(db, id, "DISPUTED", null, now);
  const thread = threadId === null ? "" : `\nスレッド: <#${threadId}>`;
  const explanation = reason === undefined ? "" : `\n理由: ${reason}`;
  const content = `Session #${id} は、${cause}ため、DISPUTEDになりました。確認してください。${thread}${explanation}`;
  enqueueEffect(db, { type: "notify_staff", content }, now);
}

export function enterState(
  db: PaddockDatabase,
  sessionId: number,
  state: SessionState,
  expiresAt: number | null,
  now: number,
): void {
  saveSessionState(db, sessionId, state, expiresAt);
  repostMessage(db, sessionId, now);
}

/** Edits the message in the thread, which notifies nobody. */
export function refreshMessage(db: PaddockDatabase, sessionId: number, now: number): void {
  enqueueEffect(db, { type: "sync_session_thread", sessionId }, now);
}

/** Posts the message again, so that the Players are notified. */
export function repostMessage(db: PaddockDatabase, sessionId: number, now: number): void {
  enqueueEffect(db, { type: "sync_session_thread", sessionId, repost: true }, now);
}

export function requireDeadline({ id, expiresAt }: SessionRecord): number {
  if (expiresAt === null) {
    throw new Error(`Session ${id} has no deadline`);
  }
  return expiresAt;
}
