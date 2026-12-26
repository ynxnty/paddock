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
  if (session.threadDeletedAt !== null) {
    return;
  }
  let { threadId } = session;
  if (threadId === null) {
    if (isTerminalSessionState(session.state)) {
      return;
    }
    const members = listParticipants(db, sessionId).map((entry) => entry.discordUserId);
    threadId = await gateway.openSessionThread(sessionId, members);
    saveSessionThread(db, sessionId, threadId);
  }

  const key = `session:${sessionId}`;
  const stored = findPersistentMessage(db, key);
  const existingMessageId = stored?.channelId === threadId ? stored.messageId : null;
  // Read again: the Session may have moved on while the thread was being opened.
  const view = readView(db, requireSession(db, sessionId));
  const messageId = await gateway.publishSessionMessage(threadId, existingMessageId, view);
  if (messageId !== null) {
    savePersistentMessage(db, { key, channelId: threadId, messageId }, now);
  }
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
