export const ROTATION_COURSE_COUNT = 3;

export type RotationAction = "view" | "reroll";

export type RotationSlot = "current" | "next" | "archived";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const JST_OFFSET_MS = 9 * HOUR_MS;

/** The Monday (`YYYY-MM-DD`) of the week in Japan that contains the given time. */
export function rotationWeekStart(timestamp: number): string {
  const inJapan = timestamp + JST_OFFSET_MS;
  const daysSinceMonday = (new Date(inJapan).getUTCDay() + 6) % 7;
  return formatDate(inJapan - daysSinceMonday * DAY_MS);
}

export function shiftRotationWeek(weekStart: string, weeks: number): string {
  return formatDate(Date.parse(weekStart) + weeks * 7 * DAY_MS);
}

function formatDate(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}

/**
 * Draws the Courses of one week. Courses of the previous week come back only when there are too few
 * others (INV-ROTATION-01). Replaced Courses, the ones a reroll discards, are avoided after that.
 */
export function drawRotationCourses(
  activeCourseIds: readonly string[],
  avoid: { previousWeek: readonly string[]; replaced: readonly string[] },
  random: () => number,
): string[] {
  if (activeCourseIds.length < ROTATION_COURSE_COUNT) {
    throw new Error(
      `Map Rotation needs at least ${ROTATION_COURSE_COUNT} active Courses, found ${activeCourseIds.length}`,
    );
  }
  const reluctance = (id: string): number => {
    if (avoid.previousWeek.includes(id)) {
      return 2;
    }
    return avoid.replaced.includes(id) ? 1 : 0;
  };
  // The sort is stable, so equally eligible Courses stay in random order.
  return shuffle(activeCourseIds, random)
    .sort((left, right) => reluctance(left) - reluctance(right))
    .slice(0, ROTATION_COURSE_COUNT);
}

function shuffle(ids: readonly string[], random: () => number): string[] {
  const remaining = [...ids];
  const shuffled: string[] = [];
  while (remaining.length > 0) {
    shuffled.push(...remaining.splice(Math.floor(random() * remaining.length), 1));
  }
  return shuffled;
}
