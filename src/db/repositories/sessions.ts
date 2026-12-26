import { and, asc, eq, inArray, isNotNull, isNull, lte, notInArray } from "drizzle-orm";
import type { SessionState, TerminalSessionState } from "../../domain/index.js";
import type { PaddockDatabase } from "../connection.js";
import { players, sessionParticipants, sessions } from "../schema.js";

// This layer may import only types from domain; the Record makes the compiler demand every state.
const TERMINAL_STATES = Object.keys({
  COMPLETED: true,
  CANCELLED: true,
} satisfies Record<TerminalSessionState, true>);

export interface SessionRecord {
  id: number;
  state: SessionState;
  threadId: string | null;
  /** The current week's Courses when the Session was created. Never changes afterwards. */
  courseIds: string[];
  /** Null before HOST_VOTE, and after nobody was left to host. */
  hostPlayerId: number | null;
  selectedCourseId: string | null;
  roomId: string | null;
  /** Deadline of the current state. In a terminal state, when the thread is to be deleted. */
  expiresAt: number | null;
  threadDeletedAt: number | null;
}

export interface SessionParticipant {
  playerId: number;
  discordUserId: string;
  readyAt: number | null;
  votedCourseId: string | null;
  /** Declined or was voted out as Host. Mutually exclusive with `hostVolunteered`. */
  hostDeclined: boolean;
  hostVolunteered: boolean;
  hostChangeVoted: boolean;
  cancelVoted: boolean;
  finishVoted: boolean;
}

export type ParticipantChoice = Partial<
  Omit<SessionParticipant, "playerId" | "discordUserId" | "readyAt">
>;

/** Creates a Session in READY_CHECK and returns its ID. */
export function insertSession(
  db: PaddockDatabase,
  session: { seasonId: number; courseIds: string[]; playerIds: number[]; expiresAt: number },
  now: number,
): number {
  const { id } = db
    .insert(sessions)
    .values({
      seasonId: session.seasonId,
      state: "READY_CHECK" satisfies SessionState,
      rotationCourseIdsJson: JSON.stringify(session.courseIds),
      expiresAt: session.expiresAt,
      createdAt: now,
    })
    .returning({ id: sessions.id })
    .get();
  db.insert(sessionParticipants)
    .values(session.playerIds.map((playerId) => ({ sessionId: id, playerId })))
    .run();
  return id;
}

export function findSession(db: PaddockDatabase, id: number): SessionRecord | undefined {
  const row = db.select().from(sessions).where(eq(sessions.id, id)).get();
  return row && toSessionRecord(row);
}

/** The Session that keeps this Player out of the Match Queue, if any. */
export function findActiveSessionId(db: PaddockDatabase, playerId: number): number | undefined {
  return db
    .select({ id: sessions.id })
    .from(sessions)
    .innerJoin(sessionParticipants, eq(sessionParticipants.sessionId, sessions.id))
    .where(
      and(eq(sessionParticipants.playerId, playerId), notInArray(sessions.state, TERMINAL_STATES)),
    )
    .get()?.id;
}

/** Sessions in the given state whose deadline has passed, longest overdue first. */
export function listExpiredSessions(
  db: PaddockDatabase,
  state: SessionState,
  now: number,
): SessionRecord[] {
  return db
    .select()
    .from(sessions)
    .where(and(eq(sessions.state, state), lte(sessions.expiresAt, now)))
    .orderBy(asc(sessions.expiresAt), asc(sessions.id))
    .all()
    .map(toSessionRecord);
}

/** Threads of finished Sessions that are due for deletion. */
export function listThreadsToDelete(
  db: PaddockDatabase,
  now: number,
): { sessionId: number; threadId: string }[] {
  return db
    .select({ sessionId: sessions.id, threadId: sessions.threadId })
    .from(sessions)
    .where(
      and(
        inArray(sessions.state, TERMINAL_STATES),
        lte(sessions.expiresAt, now),
        isNotNull(sessions.threadId),
        isNull(sessions.threadDeletedAt),
      ),
    )
    .all()
    .flatMap(({ sessionId, threadId }) => (threadId === null ? [] : [{ sessionId, threadId }]));
}

export function saveSessionState(
  db: PaddockDatabase,
  id: number,
  state: SessionState,
  expiresAt: number | null,
): void {
  db.update(sessions).set({ state, expiresAt }).where(eq(sessions.id, id)).run();
}

export function saveSessionHost(
  db: PaddockDatabase,
  id: number,
  hostPlayerId: number | null,
): void {
  db.update(sessions).set({ hostPlayerId }).where(eq(sessions.id, id)).run();
}

export function saveSelectedCourse(db: PaddockDatabase, id: number, courseId: string): void {
  db.update(sessions).set({ selectedCourseId: courseId }).where(eq(sessions.id, id)).run();
}

export function saveSessionRoomId(db: PaddockDatabase, id: number, roomId: string): void {
  db.update(sessions).set({ roomId }).where(eq(sessions.id, id)).run();
}

export function saveSessionThread(db: PaddockDatabase, id: number, threadId: string): void {
  db.update(sessions).set({ threadId }).where(eq(sessions.id, id)).run();
}

export function markThreadDeletionQueued(db: PaddockDatabase, id: number, now: number): void {
  db.update(sessions).set({ threadDeletedAt: now }).where(eq(sessions.id, id)).run();
}

export function listParticipants(db: PaddockDatabase, sessionId: number): SessionParticipant[] {
  return db
    .select({
      playerId: players.id,
      discordUserId: players.discordUserId,
      readyAt: sessionParticipants.readyAt,
      votedCourseId: sessionParticipants.votedCourseId,
      hostDeclined: sessionParticipants.hostDeclined,
      hostVolunteered: sessionParticipants.hostVolunteered,
      hostChangeVoted: sessionParticipants.hostChangeVoted,
      cancelVoted: sessionParticipants.cancelVoted,
      finishVoted: sessionParticipants.finishVoted,
    })
    .from(sessionParticipants)
    .innerJoin(players, eq(players.id, sessionParticipants.playerId))
    .where(eq(sessionParticipants.sessionId, sessionId))
    .orderBy(asc(players.id))
    .all();
}

export function markReady(
  db: PaddockDatabase,
  sessionId: number,
  playerId: number,
  now: number,
): void {
  db.update(sessionParticipants)
    .set({ readyAt: now })
    .where(
      and(eq(sessionParticipants.sessionId, sessionId), eq(sessionParticipants.playerId, playerId)),
    )
    .run();
}

export function saveParticipantChoice(
  db: PaddockDatabase,
  sessionId: number,
  playerId: number,
  choice: ParticipantChoice,
): void {
  db.update(sessionParticipants)
    .set(choice)
    .where(
      and(eq(sessionParticipants.sessionId, sessionId), eq(sessionParticipants.playerId, playerId)),
    )
    .run();
}

export function clearHostChangeVotes(db: PaddockDatabase, sessionId: number): void {
  db.update(sessionParticipants)
    .set({ hostChangeVoted: false })
    .where(eq(sessionParticipants.sessionId, sessionId))
    .run();
}

function toSessionRecord(row: typeof sessions.$inferSelect): SessionRecord {
  return {
    id: row.id,
    // insertSession and saveSessionState are the only writers of this column.
    state: row.state as SessionState,
    threadId: row.threadId,
    courseIds: JSON.parse(row.rotationCourseIdsJson) as string[],
    hostPlayerId: row.hostPlayerId,
    selectedCourseId: row.selectedCourseId,
    roomId: row.roomId,
    expiresAt: row.expiresAt,
    threadDeletedAt: row.threadDeletedAt,
  };
}
