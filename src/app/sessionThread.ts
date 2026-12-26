import {
  countDnfVotes,
  countProofs,
  type DatabaseHandle,
  findCourses,
  findLatestProofUrl,
  findPersistentMessage,
  findSession,
  listParticipants,
  type PaddockDatabase,
  type SessionRecord,
  savePersistentMessage,
  saveSessionThread,
} from "../db/index.js";
import {
  assessSubmission,
  explainCancellation,
  findTableIssues,
  hasMajority,
  isTerminalSessionState,
  tallyApprovals,
  tallyVotes,
} from "../domain/index.js";
import type { DiscordGateway, SessionView } from "./ports.js";

/**
 * Opens the Session's private thread if it has none, and brings its message up to date. Edits do
 * not notify anyone, so `repost` replaces the message with a new one instead. Call
 * through the Outbox, which keeps syncs of the same Session from overlapping.
 */
export async function syncSessionThread(
  { db }: DatabaseHandle,
  gateway: DiscordGateway,
  { sessionId, repost = false }: { sessionId: number; repost?: boolean },
  now: number,
): Promise<void> {
  const session = requireSession(db, sessionId);
  const messageKey = sessionMessageKey(sessionId);
  const existingMessageId = findPersistentMessage(db, messageKey)?.messageId ?? null;
  const isPointless = ({ state, threadDeletedAt }: SessionRecord) =>
    threadDeletedAt !== null || (existingMessageId === null && isTerminalSessionState(state));
  if (isPointless(session)) {
    return;
  }

  let { threadId } = session;
  if (threadId === null) {
    threadId = await gateway.openSessionThread(sessionId);
    // Saved before anything else can fail, so that the thread is always deleted in the end.
    saveSessionThread(db, sessionId, threadId);
  }
  if (existingMessageId === null) {
    const members = listParticipants(db, sessionId).map((entry) => entry.discordUserId);
    await gateway.inviteToThread(threadId, members);
  }

  if (repost && existingMessageId !== null) {
    // The record stays: publishing posts a new message when the recorded one is gone.
    await gateway.deleteMessage(threadId, existingMessageId);
  }

  // Read again: the Session may have moved on in the meantime.
  const latest = requireSession(db, sessionId);
  if (isPointless(latest)) {
    return;
  }
  const messageId = await gateway.publishSessionMessage(
    threadId,
    existingMessageId,
    readView(db, latest),
  );
  if (messageId !== null) {
    savePersistentMessage(db, { key: messageKey, channelId: threadId, messageId }, now);
  }
}

/** Whether the Players were ever shown the Session's message with its buttons. */
export function hasSessionMessage(db: PaddockDatabase, sessionId: number): boolean {
  return findPersistentMessage(db, sessionMessageKey(sessionId)) !== undefined;
}

/** Whether the Session's message was brought up to date at the given time or later. */
export function wasShownSince(db: PaddockDatabase, sessionId: number, since: number): boolean {
  const message = findPersistentMessage(db, sessionMessageKey(sessionId));
  return message !== undefined && message.updatedAt >= since;
}

function sessionMessageKey(sessionId: number): string {
  return `session:${sessionId}`;
}

function readView(db: PaddockDatabase, session: SessionRecord): SessionView {
  const participants = listParticipants(db, session.id);
  const courses = findCourses(db, session.courseIds);
  const host = participants.find(({ playerId }) => playerId === session.hostPlayerId);
  const support = {
    hostChange: tallyVotes(
      participants.filter((entry) => entry.hostChangeVoted).length,
      participants.length - 1,
    ),
    cancel: tallyVotes(
      participants.filter((entry) => entry.cancelVoted).length,
      participants.length,
    ),
    finish: tallyVotes(
      participants.filter((entry) => entry.finishVoted).length,
      participants.length - 1,
    ),
  };
  const proofCount = countProofs(db, session.id);
  const dnfVotes = countDnfVotes(db, session.id);
  return {
    sessionId: session.id,
    state: session.state,
    expiresAt: session.expiresAt,
    courses,
    selectedCourse: courses.find((course) => course.id === session.selectedCourseId) ?? null,
    hostDiscordId: host?.discordUserId ?? null,
    roomId: session.roomId,
    participants: participants.map((entry) => ({
      playerId: entry.playerId,
      ign: entry.ign,
      discordUserId: entry.discordUserId,
      ready: entry.readyAt !== null,
      votedCourseId: entry.votedCourseId,
      hostDeclined: entry.hostDeclined,
      hostVolunteered: entry.hostVolunteered,
      declaredRank: entry.declaredRank,
      isDnf: entry.isDnf,
      dnfVotes: tallyVotes(dnfVotes.get(entry.playerId) ?? 0, participants.length),
      approved: entry.approvedAt !== null,
      mmr:
        entry.mmrBefore === null || entry.mmrAfter === null
          ? null
          : { before: entry.mmrBefore, after: entry.mmrAfter },
    })),
    support,
    submission: {
      proofCount,
      latestProofUrl: findLatestProofUrl(db, session.id),
      ...findTableIssues(participants),
      isApprovable: assessSubmission(participants, proofCount) === "approvable",
      approval: tallyApprovals(participants),
    },
    cancellation:
      session.state === "CANCELLED"
        ? explainCancellation({
            allReady: participants.every((entry) => entry.readyAt !== null),
            majorityVoted: hasMajority(support.cancel),
            hasHost: host !== undefined,
            hasRoom: session.roomId !== null,
          })
        : null,
  };
}

function requireSession(db: PaddockDatabase, sessionId: number): SessionRecord {
  const session = findSession(db, sessionId);
  if (session === undefined) {
    throw new Error(`Session ${sessionId} does not exist`);
  }
  return session;
}
