import { completeSession } from "../../src/app/submission.js";
import {
  type DatabaseHandle,
  findPlayer,
  insertSession,
  saveSelectedCourse,
  saveSessionState,
  saveSubmissionTable,
} from "../../src/db/index.js";

interface SessionResult {
  /** Discord user IDs in finishing order. */
  finishers: string[];
  dnfs?: string[];
  courseId: string;
}

/** Runs a Session of registered Players up to its result table. Returns the Session ID. */
export function startSubmitting(
  { db }: DatabaseHandle,
  result: SessionResult,
  now: number,
): number {
  const playerIds = (discordUserIds: string[] = []) =>
    discordUserIds.map((id) => findPlayer(db, id)?.id ?? 0);
  const finishers = playerIds(result.finishers);
  const dnfs = playerIds(result.dnfs);
  const session = {
    seasonId: 1,
    courseIds: [result.courseId],
    playerIds: [...finishers, ...dnfs],
    expiresAt: now,
  };
  const id = insertSession(db, session, now);
  saveSelectedCourse(db, id, result.courseId);
  saveSessionState(db, id, "SUBMITTING", now);
  saveSubmissionTable(db, id, [
    ...finishers.map((playerId, index) => ({
      playerId,
      declaredRank: index + 1,
      isDnf: false,
      approvedAt: null,
    })),
    ...dnfs.map((playerId) => ({ playerId, declaredRank: null, isDnf: true, approvedAt: null })),
  ]);
  return id;
}

export function playSession(
  handle: DatabaseHandle,
  result: SessionResult,
  completedAt: number,
): number {
  const id = startSubmitting(handle, result, completedAt);
  completeSession(handle.db, id, completedAt);
  return id;
}
