import {
  type DatabaseHandle,
  enqueueEffect,
  findRotationCourses,
  findRotationSlot,
  findRotationWeek,
  listActiveCourseIds,
  type PaddockDatabase,
  type RotationWeek,
  runImmediateTransaction,
  saveRotationWeek,
} from "../db/index.js";
import {
  drawRotationCourses,
  type RotationAction,
  rotationWeekStart,
  shiftRotationWeek,
} from "../domain/index.js";
import type { Outbox } from "./outbox.js";
import type { PanelCourse } from "./ports.js";

export interface RotationReport {
  current: PanelCourse[];
  next: PanelCourse[];
  /** False when Discord refused the panel update, which then stays queued for retry. */
  panelUpdated: boolean;
}

interface Slots {
  current: RotationWeek;
  next: RotationWeek;
}

/** Brings the Map Rotation up to the week of `now`. Does nothing when it is already there. */
export function advanceMapRotation(handle: DatabaseHandle, now: number = Date.now()): void {
  runImmediateTransaction(handle.sqlite, () => {
    if (advance(handle.db, now).changed) {
      enqueueEffect(handle.db, { type: "update_embed", panelKey: "rotation" }, now);
      enqueueEffect(handle.db, { type: "update_embed", panelKey: "ta_ranking" }, now);
    }
  });
}

/** `/admin rotation`: shows the Map Rotation or redraws both weeks, and refreshes the panel. */
export async function runRotationAction(
  { dbHandle, outbox }: { dbHandle: DatabaseHandle; outbox: Outbox },
  action: RotationAction,
  now: number = Date.now(),
): Promise<RotationReport> {
  const { db } = dbHandle;
  const { effectId, ...courses } = runImmediateTransaction(dbHandle.sqlite, () => {
    const { slots, changed } = advance(db, now);
    if (action === "reroll") {
      reroll(db, slots, now);
    }
    if (changed || action === "reroll") {
      // The TA ranking panel lists the Courses of the current week.
      enqueueEffect(db, { type: "update_embed", panelKey: "ta_ranking" }, now);
    }
    return {
      current: findRotationCourses(db, "current") ?? [],
      next: findRotationCourses(db, "next") ?? [],
      effectId: enqueueEffect(db, { type: "update_embed", panelKey: "rotation" }, now),
    };
  });
  return { ...courses, panelUpdated: await outbox.run(effectId) };
}

function advance(db: PaddockDatabase, now: number): { slots: Slots; changed: boolean } {
  const thisWeek = rotationWeekStart(now);
  let current = findRotationSlot(db, "current");
  let next = findRotationSlot(db, "next");
  if (current === undefined || next === undefined) {
    current = drawWeek(db, thisWeek, []);
    next = drawWeek(db, shiftRotationWeek(thisWeek, 1), [current.courseIds]);
  } else if (current.weekStartJst >= thisWeek) {
    return { slots: { current, next }, changed: false };
  }
  // After a long outage, go through every missed week so that consecutive weeks still differ.
  while (current.weekStartJst < thisWeek) {
    saveRotationWeek(db, "archived", current, now);
    current = next;
    next = drawWeek(db, shiftRotationWeek(current.weekStartJst, 1), [current.courseIds]);
  }
  const slots = { current, next };
  saveSlots(db, slots, now);
  return { slots, changed: true };
}

function reroll(db: PaddockDatabase, old: Slots, now: number): void {
  const lastWeek = findRotationWeek(db, shiftRotationWeek(old.current.weekStartJst, -1));
  // Avoiding last week first would leave only the old Courses when six are active.
  const current = drawWeek(db, old.current.weekStartJst, [
    old.current.courseIds,
    lastWeek?.courseIds ?? [],
  ]);
  const next = drawWeek(db, old.next.weekStartJst, [current.courseIds, old.next.courseIds]);
  saveSlots(db, { current, next }, now);
}

function drawWeek(db: PaddockDatabase, weekStartJst: string, avoided: string[][]): RotationWeek {
  const courseIds = drawRotationCourses(listActiveCourseIds(db), avoided, Math.random);
  return { weekStartJst, courseIds };
}

function saveSlots(db: PaddockDatabase, { current, next }: Slots, now: number): void {
  saveRotationWeek(db, "current", current, now);
  saveRotationWeek(db, "next", next, now);
}
