import { eq, inArray } from "drizzle-orm";
import type { RotationSlot } from "../../domain/index.js";
import type { PaddockDatabase } from "../connection.js";
import { courses, mapRotations } from "../schema.js";

export interface RotationWeek {
  weekStartJst: string;
  courseIds: string[];
}

export function findRotationSlot(
  db: PaddockDatabase,
  slot: Exclude<RotationSlot, "archived">,
): RotationWeek | undefined {
  return toRotationWeek(db.select().from(mapRotations).where(eq(mapRotations.slot, slot)).get());
}

export function findRotationWeek(
  db: PaddockDatabase,
  weekStartJst: string,
): RotationWeek | undefined {
  return toRotationWeek(
    db.select().from(mapRotations).where(eq(mapRotations.weekStartJst, weekStartJst)).get(),
  );
}

function toRotationWeek(
  row: typeof mapRotations.$inferSelect | undefined,
): RotationWeek | undefined {
  return (
    row && {
      weekStartJst: row.weekStartJst,
      courseIds: JSON.parse(row.courseIdsJson) as string[],
    }
  );
}

/** Creates the week, or replaces its slot and Courses if it is already stored. */
export function saveRotationWeek(
  db: PaddockDatabase,
  slot: RotationSlot,
  { weekStartJst, courseIds }: RotationWeek,
  now: number,
): void {
  const values = { slot, courseIdsJson: JSON.stringify(courseIds) };
  db.insert(mapRotations)
    .values({ weekStartJst, ...values, createdAt: now })
    .onConflictDoUpdate({ target: mapRotations.weekStartJst, set: values })
    .run();
}

/** Courses of a Map Rotation slot in their stored order, or null when the slot does not exist yet. */
export function findRotationCourses(
  db: PaddockDatabase,
  slot: Exclude<RotationSlot, "archived">,
): { id: string; name: string; laps: number }[] | null {
  const rotation = findRotationSlot(db, slot);
  if (rotation === undefined) {
    return null;
  }
  const ids = rotation.courseIds;
  const rows = db.select().from(courses).where(inArray(courses.id, ids)).all();
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => {
    const course = byId.get(id);
    return course === undefined ? [] : [{ id: course.id, name: course.name, laps: course.laps }];
  });
}
