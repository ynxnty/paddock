import {
  type DatabaseHandle,
  findCourses,
  findPersistentMessage,
  findSession,
  listParticipants,
  type PaddockDatabase,
  type SessionRecord,
  savePersistentMessage,
  saveSessionThread,
} from "../db/index.js";
import { isTerminalSessionState } from "../domain/index.js";
import type { DiscordGateway, SessionView } from "./ports.js";

/**
 * Opens the Session's private thread if it has none, and brings its message up to date. Call
 * through the Outbox, which keeps syncs of the same Session from overlapping.
 */
export async function syncSessionThread(
  { db }: DatabaseHandle,
  gateway: DiscordGateway,
  sessionId: number,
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

function sessionMessageKey(sessionId: number): string {
  return `session:${sessionId}`;
}

function readView(db: PaddockDatabase, session: SessionRecord): SessionView {
  return {
    sessionId: session.id,
    state: session.state,
    expiresAt: session.expiresAt,
    courses: findCourses(db, session.courseIds),
    participants: listParticipants(db, session.id).map(({ discordUserId, readyAt }) => ({
      discordUserId,
      ready: readyAt !== null,
    })),
  };
}

function requireSession(db: PaddockDatabase, sessionId: number): SessionRecord {
  const session = findSession(db, sessionId);
  if (session === undefined) {
    throw new Error(`Session ${sessionId} does not exist`);
  }
  return session;
}
