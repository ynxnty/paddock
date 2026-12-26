import { count, eq, inArray } from "drizzle-orm";
import type { PaddockDatabase } from "../connection.js";
import { courses, mapRotations, queueEntries } from "../schema.js";

export function countQueueEntries(db: PaddockDatabase): number {
  return db.select({ value: count() }).from(queueEntries).get()?.value ?? 0;
}

/** Courses of a Map Rotation slot in their stored order, or null when the slot does not exist yet. */
export function findRotationCourses(
  db: PaddockDatabase,
  slot: "current" | "next",
): { name: string; laps: number }[] | null {
  const rotation = db.select().from(mapRotations).where(eq(mapRotations.slot, slot)).get();
  if (rotation === undefined) {
    return null;
  }
  const ids = JSON.parse(rotation.courseIdsJson) as string[];
  const rows = db.select().from(courses).where(inArray(courses.id, ids)).all();
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => {
    const course = byId.get(id);
    return course === undefined ? [] : [{ name: course.name, laps: course.laps }];
  });
}
