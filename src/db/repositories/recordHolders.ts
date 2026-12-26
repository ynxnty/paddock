import { and, asc, eq } from "drizzle-orm";
import type { PaddockDatabase } from "../connection.js";
import { courses, players, taSubmissions } from "../schema.js";

/** The Course's role and its Record Holder: the fastest approved time, earliest submission first. */
export function findRecordHolder(
  db: PaddockDatabase,
  courseId: string,
): { roleId: string; discordUserId: string | null } {
  const course = db.select().from(courses).where(eq(courses.id, courseId)).get();
  if (course === undefined) {
    throw new Error(`Unknown Course: ${courseId}`);
  }
  const holder = db
    .select({ discordUserId: players.discordUserId })
    .from(taSubmissions)
    .innerJoin(players, eq(players.id, taSubmissions.playerId))
    .where(and(eq(taSubmissions.courseId, courseId), eq(taSubmissions.status, "APPROVED")))
    .orderBy(asc(taSubmissions.timeMs), asc(taSubmissions.submittedAt), asc(taSubmissions.id))
    .limit(1)
    .get();
  return { roleId: course.recordHolderRoleId, discordUserId: holder?.discordUserId ?? null };
}
