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

/** Brings the Map Rotation up to the week of `now`. Does nothing when it is already there. */
export function advanceMapRotation(handle: DatabaseHandle, now: number = Date.now()): void {
  runImmediateTransaction(handle.sqlite, () => advance(handle.db, now));
}

/** `/admin rotation`: shows the Map Rotation or redraws both weeks, and refreshes the panel. */
export async function runRotationAction(
  { dbHandle, outbox }: { dbHandle: DatabaseHandle; outbox: Outbox },
  action: RotationAction,
  now: number = Date.now(),
): Promise<RotationReport> {
  const { db } = dbHandle;
  const { effectId, ...weeks } = runImmediateTransaction(dbHandle.sqlite, () => {
    advance(db, now);
    if (action === "reroll") {
      reroll(db, now);
    }
    return {
      current: findRotationCourses(db, "current") ?? [],
      next: findRotationCourses(db, "next") ?? [],
      effectId: enqueueEffect(db, { type: "update_embed", panelKey: "rotation" }, now),
    };
  });
  return { ...weeks, panelUpdated: await outbox.run(effectId) };
}

function advance(db: PaddockDatabase, now: number): void {
  const thisWeek = rotationWeekStart(now);
  let current = findRotationSlot(db, "current");
  let next = findRotationSlot(db, "next");
  if (current !== undefined && next !== undefined && current.weekStartJst >= thisWeek) {
    return;
  }
  if (current === undefined || next === undefined) {
    current = drawWeek(db, thisWeek, []);
    next = drawWeek(db, shiftRotationWeek(thisWeek, 1), current.courseIds);
  }
  // After a long outage, go through every missed week so that consecutive weeks still differ.
  while (current.weekStartJst < thisWeek) {
    saveRotationWeek(db, "archived", current, now);
    current = next;
    next = drawWeek(db, shiftRotationWeek(current.weekStartJst, 1), current.courseIds);
  }
  saveSlots(db, current, next, now);
}

function reroll(db: PaddockDatabase, now: number): void {
  const oldCurrent = findRotationSlot(db, "current");
  const oldNext = findRotationSlot(db, "next");
  if (oldCurrent === undefined || oldNext === undefined) {
    throw new Error("Map Rotation has no weeks to reroll");
  }
  const lastWeek = findRotationWeek(db, shiftRotationWeek(oldCurrent.weekStartJst, -1));
  const current = drawWeek(
    db,
    oldCurrent.weekStartJst,
    lastWeek?.courseIds ?? [],
    oldCurrent.courseIds,
  );
  const next = drawWeek(db, oldNext.weekStartJst, current.courseIds, oldNext.courseIds);
  saveSlots(db, current, next, now);
}

function drawWeek(
  db: PaddockDatabase,
  weekStartJst: string,
  previousWeek: string[],
  replaced: string[] = [],
): RotationWeek {
  const avoid = { previousWeek, replaced };
  return {
    weekStartJst,
    courseIds: drawRotationCourses(listActiveCourseIds(db), avoid, Math.random),
  };
}

function saveSlots(
  db: PaddockDatabase,
  current: RotationWeek,
  next: RotationWeek,
  now: number,
): void {
  saveRotationWeek(db, "current", current, now);
  saveRotationWeek(db, "next", next, now);
  // The TA ranking panel lists the Courses of the current week.
  for (const panelKey of ["rotation", "ta_ranking"] as const) {
    enqueueEffect(db, { type: "update_embed", panelKey }, now);
  }
}
