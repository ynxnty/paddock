import {
  type DatabaseHandle,
  enqueueEffect,
  findPlayer,
  findPlayerPenalty,
  findTaStanding,
  findTaSubmission,
  insertTaSubmission,
  listActiveCourses,
  type PaddockDatabase,
  runImmediateTransaction,
  saveTaReview,
  saveTaRevocation,
} from "../db/index.js";
import {
  findSubmissionObstacle,
  formatLapTime,
  formatPlayerId,
  normalizeYouTubeUrl,
  parseLapTime,
  type TaSubmission,
  type TaSubmissionStatus,
} from "../domain/index.js";

export interface CourseChoice {
  id: string;
  name: string;
}

export interface TimeAttackEntry {
  discordUserId: string;
  /** Course ID, which the command's suggestions fill in. */
  course: string;
  time: string;
  videoUrl: string;
}

export type SubmitTimeAttackResult =
  | { outcome: "submitted"; submissionId: number; courseName: string; timeMs: number }
  | { outcome: "not_faster"; bestMs: number }
  | {
      outcome:
        | "invalid_time"
        | "invalid_url"
        | "unknown_course"
        | "not_registered"
        | "banned"
        | "already_pending";
    };

export interface TimeAttackReview {
  submissionId: number;
  staffDiscordId: string;
  decision: { status: "APPROVED" } | { status: "REJECTED"; reason: string };
}

export type ReviewTimeAttackResult =
  { outcome: "reviewed" | "already_reviewed"; submission: TaSubmission } | { outcome: "not_found" };

export interface TimeAttackRevocation {
  submissionId: number;
  staffDiscordId: string;
  reason: string | null;
}

export type RevokeTimeAttackResult =
  | { outcome: "revoked"; submission: TaSubmission }
  | { outcome: "not_approved"; status: TaSubmissionStatus }
  | { outcome: "not_found" };

/** Active Courses whose ID or name contains the text. */
export function listCourseChoices({ db }: DatabaseHandle, text: string): CourseChoice[] {
  const query = text.trim().toLowerCase();
  return listActiveCourses(db).filter(
    ({ id, name }) => id.includes(query) || name.toLowerCase().includes(query),
  );
}

export function submitTimeAttack(
  { sqlite, db }: DatabaseHandle,
  { discordUserId, course: courseId, time, videoUrl: videoInput }: TimeAttackEntry,
  now: number = Date.now(),
): SubmitTimeAttackResult {
  const timeMs = parseLapTime(time);
  if (timeMs === null) {
    return { outcome: "invalid_time" };
  }
  const videoUrl = normalizeYouTubeUrl(videoInput);
  if (videoUrl === null) {
    return { outcome: "invalid_url" };
  }
  return runImmediateTransaction(sqlite, () => {
    const player = findPlayer(db, discordUserId);
    const penalty = player && findPlayerPenalty(db, player.id);
    if (player === undefined || penalty === undefined) {
      return { outcome: "not_registered" };
    }
    const course = listActiveCourses(db).find(({ id }) => id === courseId);
    if (course === undefined) {
      return { outcome: "unknown_course" };
    }
    const standing = findTaStanding(db, player.id, course.id);
    const obstacle = findSubmissionObstacle({
      penaltyLevel: penalty.state.level,
      ...standing,
      timeMs,
    });
    if (obstacle === "not_faster") {
      return { outcome: obstacle, bestMs: standing.bestApprovedMs ?? timeMs };
    }
    if (obstacle !== null) {
      return { outcome: obstacle };
    }
    const entry = { playerId: player.id, courseId: course.id, timeMs, videoUrl };
    const submissionId = insertTaSubmission(db, entry, now);
    enqueueEffect(db, { type: "request_ta_review", submissionId }, now);
    return { outcome: "submitted", submissionId, courseName: course.name, timeMs };
  });
}

/** Approves or rejects a pending submission. A submission that was already reviewed stays as it is. */
export function reviewTimeAttack(
  { sqlite, db }: DatabaseHandle,
  { submissionId, staffDiscordId, decision }: TimeAttackReview,
  now: number = Date.now(),
): ReviewTimeAttackResult {
  return runImmediateTransaction(sqlite, () => {
    const pending = findTaSubmission(db, submissionId);
    if (pending === undefined) {
      return { outcome: "not_found" };
    }
    if (pending.status !== "PENDING") {
      return { outcome: "already_reviewed", submission: pending };
    }
    const reason = decision.status === "REJECTED" ? decision.reason : null;
    const review = { status: decision.status, reviewedByDiscordId: staffDiscordId, reason };
    saveTaReview(db, submissionId, review, now);
    const submission: TaSubmission = { ...pending, ...review };
    if (decision.status === "APPROVED") {
      notifySubmitter(db, submission, "✅ タイムアタック記録が承認されました。", now);
      syncStandings(db, submission.courseId, now);
    } else {
      notifySubmitter(db, submission, "❌ タイムアタック記録が却下されました。", now);
    }
    return { outcome: "reviewed", submission };
  });
}

/** `/admin ta-revoke`: withdraws an approved record, but keeps it in the history. */
export function revokeTimeAttack(
  { sqlite, db }: DatabaseHandle,
  { submissionId, staffDiscordId, reason }: TimeAttackRevocation,
  now: number = Date.now(),
): RevokeTimeAttackResult {
  return runImmediateTransaction(sqlite, () => {
    const approved = findTaSubmission(db, submissionId);
    if (approved === undefined) {
      return { outcome: "not_found" };
    }
    if (approved.status !== "APPROVED") {
      return { outcome: "not_approved", status: approved.status };
    }
    saveTaRevocation(db, submissionId, reason);
    const submission: TaSubmission = { ...approved, status: "REVOKED", reason };
    syncStandings(db, submission.courseId, now);
    notifySubmitter(db, submission, "⚠️ タイムアタック記録の承認が取り消されました。", now);
    const content = [
      `[監査] <@${staffDiscordId}> がTime Attack Record #${submissionId} を取り消しました。`,
      `${formatPlayerId(submission.playerId)}（<@${submission.discordUserId}>） / ${describeRecord(submission)}`,
      `理由: ${reason ?? "なし"}`,
    ].join("\n");
    enqueueEffect(db, { type: "notify_admin_log", content }, now);
    return { outcome: "revoked", submission };
  });
}

function syncStandings(db: PaddockDatabase, courseId: string, now: number): void {
  enqueueEffect(db, { type: "update_embed", panelKey: "ta_ranking" }, now);
  enqueueEffect(db, { type: "sync_record_holder_role", courseId }, now);
}

function notifySubmitter(
  db: PaddockDatabase,
  submission: TaSubmission,
  headline: string,
  now: number,
): void {
  const { discordUserId, reason } = submission;
  const lines = [headline, describeRecord(submission)];
  if (reason !== null) {
    lines.push(`理由: ${reason}`);
  }
  enqueueEffect(db, { type: "notify_user", discordUserId, content: lines.join("\n") }, now);
}

function describeRecord({ courseName, timeMs }: TaSubmission): string {
  return `${courseName} / ${formatLapTime(timeMs)}`;
}
