import { asc, eq, inArray, notInArray } from "drizzle-orm";
import type { CourseConfig } from "../../config/index.js";
import type { PaddockDatabase } from "../connection.js";
import { courses } from "../schema.js";

/**
 * Upserts every configured Course. Courses missing from the configuration are deactivated rather
 * than deleted, because past Sessions and Time Attack Records still reference them.
 */
export function syncCourses(db: PaddockDatabase, configured: readonly CourseConfig[]): void {
  for (const course of configured) {
    const values = {
      name: course.name,
      laps: course.laps,
      active: course.active,
      recordHolderRoleId: course.record_holder_role_id,
    };
    db.insert(courses)
      .values({ id: course.id, ...values })
      .onConflictDoUpdate({ target: courses.id, set: values })
      .run();
  }
  db.update(courses)
    .set({ active: false })
    .where(
      notInArray(
        courses.id,
        configured.map((course) => course.id),
      ),
    )
    .run();
}

/** The given Courses in the given order. Unknown IDs are left out. */
export function findCourses(
  db: PaddockDatabase,
  ids: readonly string[],
): { id: string; name: string; laps: number }[] {
  const rows = db
    .select()
    .from(courses)
    .where(inArray(courses.id, [...ids]))
    .all();
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => {
    const course = byId.get(id);
    return course === undefined ? [] : [{ id, name: course.name, laps: course.laps }];
  });
}

export function listActiveCourses(db: PaddockDatabase): { id: string; name: string }[] {
  return db
    .select({ id: courses.id, name: courses.name })
    .from(courses)
    .where(eq(courses.active, true))
    .orderBy(asc(courses.id))
    .all();
}

export function listActiveCourseIds(db: PaddockDatabase): string[] {
  return listActiveCourses(db).map((course) => course.id);
}
