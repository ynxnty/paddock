import {
  clearHostChangeVotes,
  type DatabaseHandle,
  enqueueEffect,
  findSession,
  listExpiredSessions,
  listParticipants,
  type PaddockDatabase,
  runImmediateTransaction,
  type SessionParticipant,
  type SessionRecord,
  saveParticipantChoice,
  saveSelectedCourse,
  saveSessionHost,
  saveSessionRoomId,
  saveSessionState,
} from "../db/index.js";
import {
  CANCELLED_THREAD_GRACE_MS,
  drawHost,
  finishVoteOpensAt,
  HOST_VOTE_MS,
  hasMajority,
  isBeforeRace,
  MINUTE_MS,
  normalizeRoomId,
  RACING_MS,
  ROOM_SETUP_MS,
  SESSION_STATES,
  type SessionState,
  SUBMITTING_MS,
  selectCourse,
  tallyVotes,
  type VoteTally,
} from "../domain/index.js";
import { recordViolation } from "./penalties.js";
import { wasShownSince } from "./sessionThread.js";

export type ParticipationDenial =
  | { outcome: "not_participant" }
  /** The Session has left the states that allow this, or does not exist. */
  | { outcome: "closed" };

type HostDenial = ParticipationDenial | { outcome: "not_host" };

/** Voting a second time withdraws the vote. */
export type MajorityVoteResult =
  ({ outcome: "recorded" | "withdrawn" } & VoteTally) | { outcome: "passed" };

export type CourseVoteResult = ParticipationDenial | { outcome: "voted" | "unknown_course" };
export type DeclineHostResult = HostDenial | { outcome: "replaced" | "cancelled" };
export type VolunteerResult =
  ParticipationDenial | { outcome: "volunteered" | "already_volunteered" | "already_host" };
export type HostChangeResult = ParticipationDenial | MajorityVoteResult | { outcome: "is_host" };
export type RoomIdEntryCheck = HostDenial | { outcome: "allowed" };
export type RoomIdResult =
  HostDenial | { outcome: "started" | "corrected" | "unchanged" | "invalid" };
export type FinishRaceResult =
  ParticipationDenial | MajorityVoteResult | { outcome: "too_early"; opensAt: number };

const BEFORE_RACE = SESSION_STATES.filter(isBeforeRace);
const ROOM_ID_STATES: readonly SessionState[] = ["ROOM_SETUP", "RACING"];

interface Action {
  db: PaddockDatabase;
  session: SessionRecord;
  participants: SessionParticipant[];
  /** The Player who acts. */
  actor: SessionParticipant;
  isHost: boolean;
  now: number;
}

/** Draws the first Host and opens the Course vote. Call inside a transaction. */
export function startHostVote(db: PaddockDatabase, sessionId: number, now: number): void {
  saveSessionHost(db, sessionId, drawHost(listParticipants(db, sessionId), Math.random));
  enterState(db, sessionId, "HOST_VOTE", now + HOST_VOTE_MS, now);
}

/** Polling task: moves on every Session whose current state has run out of time. */
export function advanceSessions({ sqlite, db }: DatabaseHandle, now: number = Date.now()): void {
  runImmediateTransaction(sqlite, () => {
    for (const state of ["HOST_VOTE", "ROOM_SETUP", "RACING"] as const) {
      for (const session of listExpiredSessions(db, state, now)) {
        timeOut(db, session, now);
      }
    }
  });
}

/** Records or replaces the Player's vote. The last missing vote selects the Course. */
export function voteForCourse(
  handle: DatabaseHandle,
  sessionId: number,
  discordUserId: string,
  courseId: string,
  now: number = Date.now(),
): CourseVoteResult {
  return act(handle, sessionId, discordUserId, ["HOST_VOTE"], now, (action) => {
    const { db, session, participants, actor } = action;
    if (!session.courseIds.includes(courseId)) {
      return { outcome: "unknown_course" };
    }
    saveParticipantChoice(db, sessionId, actor.playerId, { votedCourseId: courseId });
    if (participants.every((entry) => entry === actor || entry.votedCourseId !== null)) {
      startRoomSetup(db, session, now);
    } else {
      refreshMessage(db, sessionId, now);
    }
    return { outcome: "voted" };
  });
}

export function declineHost(
  handle: DatabaseHandle,
  sessionId: number,
  discordUserId: string,
  now: number = Date.now(),
): DeclineHostResult {
  return act(handle, sessionId, discordUserId, BEFORE_RACE, now, (action) =>
    action.isHost ? { outcome: replaceHost(action) } : { outcome: "not_host" },
  );
}

/** Puts the Player first in line for when the current Host steps down. */
export function volunteerAsHost(
  handle: DatabaseHandle,
  sessionId: number,
  discordUserId: string,
  now: number = Date.now(),
): VolunteerResult {
  return act(handle, sessionId, discordUserId, BEFORE_RACE, now, ({ db, actor, isHost }) => {
    if (isHost) {
      return { outcome: "already_host" };
    }
    if (actor.hostVolunteered) {
      return { outcome: "already_volunteered" };
    }
    const choice = { hostVolunteered: true, hostDeclined: false };
    saveParticipantChoice(db, sessionId, actor.playerId, choice);
    refreshMessage(db, sessionId, now);
    return { outcome: "volunteered" };
  });
}

export function requestHostChange(
  handle: DatabaseHandle,
  sessionId: number,
  discordUserId: string,
  now: number = Date.now(),
): HostChangeResult {
  return act(handle, sessionId, discordUserId, BEFORE_RACE, now, (action) =>
    action.isHost
      ? { outcome: "is_host" }
      : toggleVote(action, "hostChangeVoted", () => replaceHost(action)),
  );
}

export function voteForCancellation(
  handle: DatabaseHandle,
  sessionId: number,
  discordUserId: string,
  now: number = Date.now(),
): MajorityVoteResult | ParticipationDenial {
  return act(handle, sessionId, discordUserId, BEFORE_RACE, now, (action) =>
    toggleVote(action, "cancelVoted", () => cancelSession(action.db, sessionId, now)),
  );
}

/** Whether to open the room ID modal for this Player. Changes nothing by itself. */
export function checkRoomIdEntry(
  handle: DatabaseHandle,
  sessionId: number,
  discordUserId: string,
  now: number = Date.now(),
): RoomIdEntryCheck {
  return act(handle, sessionId, discordUserId, ROOM_ID_STATES, now, ({ isHost }) => ({
    outcome: isHost ? "allowed" : "not_host",
  }));
}

/** Starts the race, or corrects the room ID of a race that has already started. */
export function submitRoomId(
  handle: DatabaseHandle,
  sessionId: number,
  discordUserId: string,
  input: string,
  now: number = Date.now(),
): RoomIdResult {
  return act(handle, sessionId, discordUserId, ROOM_ID_STATES, now, ({ db, session, isHost }) => {
    if (!isHost) {
      return { outcome: "not_host" };
    }
    const roomId = normalizeRoomId(input);
    if (roomId === null) {
      return { outcome: "invalid" };
    }
    if (roomId === session.roomId) {
      return { outcome: "unchanged" };
    }
    saveSessionRoomId(db, sessionId, roomId);
    if (session.state === "RACING") {
      repostMessage(db, sessionId, now);
      return { outcome: "corrected" };
    }
    enterState(db, sessionId, "RACING", now + RACING_MS, now);
    return { outcome: "started" };
  });
}

/** The Host ends the race at once; the others need a majority, and some time to have passed. */
export function finishRace(
  handle: DatabaseHandle,
  sessionId: number,
  discordUserId: string,
  now: number = Date.now(),
): FinishRaceResult {
  return act(handle, sessionId, discordUserId, ["RACING"], now, (action) => {
    const startSubmitting = () =>
      enterState(action.db, sessionId, "SUBMITTING", now + SUBMITTING_MS, now);
    if (action.isHost) {
      startSubmitting();
      return { outcome: "passed" };
    }
    const opensAt = finishVoteOpensAt(requireDeadline(action.session));
    return now < opensAt
      ? { outcome: "too_early", opensAt }
      : toggleVote(action, "finishVoted", startSubmitting);
  });
}

/**
 * Runs `perform` in one transaction if the Player takes part and the Session is in one of `states`.
 * An overdue Session times out first, so that nobody acts in a state that has already ended.
 */
function act<T>(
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

function toggleVote(
  { db, session, participants, actor, now }: Action,
  vote: "hostChangeVoted" | "cancelVoted" | "finishVoted",
  onMajority: () => void,
): MajorityVoteResult {
  const supports = !actor[vote];
  saveParticipantChoice(db, session.id, actor.playerId, { [vote]: supports });
  const othersInFavor = participants.filter((entry) => entry !== actor && entry[vote]).length;
  // The Host declines or ends the race directly, and so only votes on a cancellation.
  const voterCount = vote === "cancelVoted" ? participants.length : participants.length - 1;
  const tally = tallyVotes(othersInFavor + (supports ? 1 : 0), voterCount);
  if (hasMajority(tally)) {
    onMajority();
    return { outcome: "passed" };
  }
  refreshMessage(db, session.id, now);
  return { outcome: supports ? "recorded" : "withdrawn", ...tally };
}

/** The outgoing Host counts as declined. Cancels the Session when nobody is left to take over. */
function replaceHost({ db, session, participants, now }: Action): "replaced" | "cancelled" {
  const { hostPlayerId } = session;
  if (hostPlayerId !== null) {
    const choice = { hostDeclined: true, hostVolunteered: false };
    saveParticipantChoice(db, session.id, hostPlayerId, choice);
  }
  clearHostChangeVotes(db, session.id);
  const candidates = participants.filter((entry) => entry.playerId !== hostPlayerId);
  const nextHostId = drawHost(candidates, Math.random);
  saveSessionHost(db, session.id, nextHostId);
  if (nextHostId === null) {
    cancelSession(db, session.id, now);
    return "cancelled";
  }
  if (session.state === "ROOM_SETUP") {
    // The new Host answers for this deadline with a Penalty Level, so they get all of it.
    enterState(db, session.id, "ROOM_SETUP", now + ROOM_SETUP_MS, now);
  } else {
    repostMessage(db, session.id, now);
  }
  return "replaced";
}

function timeOut(db: PaddockDatabase, session: SessionRecord, now: number): void {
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
      enterState(db, session.id, "DISPUTED", null, now);
      const thread = session.threadId === null ? "" : `\nスレッド: <#${session.threadId}>`;
      const content = `Session #${session.id} は、レース開始から${RACING_MS / MINUTE_MS}分以内に終了しなかったため、DISPUTEDになりました。確認してください。${thread}`;
      enqueueEffect(db, { type: "notify_staff", content }, now);
      break;
    }
    default:
      // Other states time out elsewhere, or not at all.
      break;
  }
}

function startRoomSetup(db: PaddockDatabase, session: SessionRecord, now: number): void {
  const votes = listParticipants(db, session.id).map((entry) => entry.votedCourseId);
  saveSelectedCourse(db, session.id, selectCourse(session.courseIds, votes, Math.random));
  enterState(db, session.id, "ROOM_SETUP", now + ROOM_SETUP_MS, now);
}

function cancelSession(db: PaddockDatabase, sessionId: number, now: number): void {
  enterState(db, sessionId, "CANCELLED", now + CANCELLED_THREAD_GRACE_MS, now);
}

function enterState(
  db: PaddockDatabase,
  sessionId: number,
  state: SessionState,
  expiresAt: number | null,
  now: number,
): void {
  saveSessionState(db, sessionId, state, expiresAt);
  repostMessage(db, sessionId, now);
}

function refreshMessage(db: PaddockDatabase, sessionId: number, now: number): void {
  enqueueEffect(db, { type: "sync_session_thread", sessionId }, now);
}

function repostMessage(db: PaddockDatabase, sessionId: number, now: number): void {
  enqueueEffect(db, { type: "sync_session_thread", sessionId, repost: true }, now);
}

function requireDeadline({ id, expiresAt }: SessionRecord): number {
  if (expiresAt === null) {
    throw new Error(`Session ${id} has no deadline`);
  }
  return expiresAt;
}
