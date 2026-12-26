import { and, asc, eq } from "drizzle-orm";
import type { TaSubmission, TaSubmissionStatus } from "../../domain/index.js";
import type { PaddockDatabase } from "../connection.js";
import { courses, players, taSubmissions } from "../schema.js";

export interface RankedRecord {
  discordUserId: string;
  ign: string;
  timeMs: number;
}

export function insertTaSubmission(
  db: PaddockDatabase,
  submission: { playerId: number; courseId: string; timeMs: number; videoUrl: string },
  now: number,
): number {
  return db
    .insert(taSubmissions)
    .values({ ...submission, status: "PENDING" satisfies TaSubmissionStatus, submittedAt: now })
    .returning({ id: taSubmissions.id })
    .get().id;
}

export function findTaSubmission(db: PaddockDatabase, id: number): TaSubmission | undefined {
  const row = db
    .select({
      id: taSubmissions.id,
      courseId: taSubmissions.courseId,
      courseName: courses.name,
      playerId: taSubmissions.playerId,
      discordUserId: players.discordUserId,
      ign: players.ign,
      timeMs: taSubmissions.timeMs,
      videoUrl: taSubmissions.videoUrl,
      status: taSubmissions.status,
      submittedAt: taSubmissions.submittedAt,
      reviewedByDiscordId: taSubmissions.reviewedByDiscordId,
      reason: taSubmissions.reason,
    })
    .from(taSubmissions)
    .innerJoin(players, eq(players.id, taSubmissions.playerId))
    .innerJoin(courses, eq(courses.id, taSubmissions.courseId))
    .where(eq(taSubmissions.id, id))
    .get();
  // This repository is the only writer of the status.
  return row && { ...row, status: row.status as TaSubmissionStatus };
}

/** What decides whether the Player may submit another time for the Course. */
export function findTaStanding(
  db: PaddockDatabase,
  playerId: number,
  courseId: string,
): { hasPending: boolean; bestApprovedMs: number | null } {
  const rows = db
    .select({ status: taSubmissions.status, timeMs: taSubmissions.timeMs })
    .from(taSubmissions)
    .where(and(eq(taSubmissions.playerId, playerId), eq(taSubmissions.courseId, courseId)))
    .orderBy(asc(taSubmissions.timeMs))
    .all();
  return {
    hasPending: rows.some((row) => row.status === "PENDING"),
    bestApprovedMs: rows.find((row) => row.status === "APPROVED")?.timeMs ?? null,
  };
}

export function saveTaReview(
  db: PaddockDatabase,
  id: number,
  review: { status: "APPROVED" | "REJECTED"; reviewedByDiscordId: string; reason: string | null },
  now: number,
): void {
  db.update(taSubmissions)
    .set({ ...review, reviewedAt: now })
    .where(eq(taSubmissions.id, id))
    .run();
}

/** Keeps the original reviewer, so that the history still shows who approved the record. */
export function saveTaRevocation(db: PaddockDatabase, id: number, reason: string | null): void {
  db.update(taSubmissions)
    .set({ status: "REVOKED" satisfies TaSubmissionStatus, reason })
    .where(eq(taSubmissions.id, id))
    .run();
}

/** Each Player's best approved time, fastest first. Equal times rank by earliest submission. */
export function listCourseRanking(
  db: PaddockDatabase,
  courseId: string,
  limit: number,
): RankedRecord[] {
  const rows = db
    .select({
      discordUserId: players.discordUserId,
      ign: players.ign,
      timeMs: taSubmissions.timeMs,
    })
    .from(taSubmissions)
    .innerJoin(players, eq(players.id, taSubmissions.playerId))
    .where(and(eq(taSubmissions.courseId, courseId), eq(taSubmissions.status, "APPROVED")))
    .orderBy(asc(taSubmissions.timeMs), asc(taSubmissions.submittedAt), asc(taSubmissions.id))
    .all();
  const bestByPlayer = new Map<string, RankedRecord>();
  for (const row of rows) {
    if (!bestByPlayer.has(row.discordUserId)) {
      bestByPlayer.set(row.discordUserId, row);
    }
  }
  return [...bestByPlayer.values()].slice(0, limit);
}

/** The Course's role and its Record Holder, who leads the ranking. */
export function findRecordHolder(
  db: PaddockDatabase,
  courseId: string,
): { roleId: string; discordUserId: string | null } {
  const course = db.select().from(courses).where(eq(courses.id, courseId)).get();
  if (course === undefined) {
    throw new Error(`Unknown Course: ${courseId}`);
  }
  const [holder] = listCourseRanking(db, courseId, 1);
  return { roleId: course.recordHolderRoleId, discordUserId: holder?.discordUserId ?? null };
}
