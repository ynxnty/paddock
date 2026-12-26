import {
  type DatabaseHandle,
  enqueueEffect,
  findPlayer,
  findReport,
  findSession,
  hasReport,
  insertReport,
  listParticipants,
  runImmediateTransaction,
  saveReportReview,
} from "../db/index.js";
import {
  findReportObstacle,
  normalizeVideoUrl,
  parsePlayerId,
  type Report,
  type ReportCategory,
  type ReportObstacle,
  type ReportVerdict,
} from "../domain/index.js";
import { recordViolation, recordWarning } from "./penalties.js";

export interface ReportEntry {
  sessionId: number;
  reporterDiscordId: string;
  /** Player ID as typed by the reporter, such as `P0001`. */
  targetId: string;
  category: ReportCategory;
  videoUrl: string;
}

export type SubmitReportResult =
  | { outcome: "submitted"; reportId: number }
  | { outcome: "invalid_url" | "session_not_found" | ReportObstacle };

export interface ReportReview {
  reportId: number;
  staffDiscordId: string;
  verdict: ReportVerdict;
}

export type ReviewReportResult =
  { outcome: "reviewed" | "already_reviewed"; report: Report } | { outcome: "not_found" };

export function submitReport(
  { sqlite, db }: DatabaseHandle,
  { sessionId, reporterDiscordId, targetId, category, videoUrl: videoInput }: ReportEntry,
  now: number = Date.now(),
): SubmitReportResult {
  const videoUrl = normalizeVideoUrl(videoInput);
  if (videoUrl === null) {
    return { outcome: "invalid_url" };
  }
  return runImmediateTransaction(sqlite, () => {
    const session = findSession(db, sessionId);
    if (session === undefined) {
      return { outcome: "session_not_found" };
    }
    const reporterPlayerId = findPlayer(db, reporterDiscordId)?.id;
    if (reporterPlayerId === undefined) {
      return { outcome: "not_participant" };
    }
    const targetPlayerId = parsePlayerId(targetId);
    if (targetPlayerId === null) {
      return { outcome: "target_not_participant" };
    }
    const obstacle = findReportObstacle({
      completedAt: session.completedAt,
      participantIds: listParticipants(db, sessionId).map(({ playerId }) => playerId),
      reporterId: reporterPlayerId,
      targetId: targetPlayerId,
      isDuplicate: hasReport(db, { sessionId, reporterPlayerId, targetPlayerId }),
      now,
    });
    if (obstacle !== null) {
      return { outcome: obstacle };
    }
    const report = { sessionId, reporterPlayerId, targetPlayerId, category, videoUrl };
    const reportId = insertReport(db, report, now);
    enqueueEffect(db, { type: "request_report_review", reportId }, now);
    return { outcome: "submitted", reportId };
  });
}

/**
 * Approves or rejects a pending Report. Ratings never change, and a Report that was already
 * reviewed stays as it is.
 */
export function reviewReport(
  { sqlite, db }: DatabaseHandle,
  { reportId, staffDiscordId, verdict }: ReportReview,
  now: number = Date.now(),
): ReviewReportResult {
  return runImmediateTransaction(sqlite, () => {
    const pending = findReport(db, reportId);
    if (pending === undefined) {
      return { outcome: "not_found" };
    }
    if (pending.status !== "PENDING") {
      return { outcome: "already_reviewed", report: pending };
    }
    const review = { status: verdict, reviewedByDiscordId: staffDiscordId };
    saveReportReview(db, reportId, review);
    if (verdict === "APPROVED") {
      const { category, target, sessionId } = pending;
      if (category === "malicious") {
        recordViolation(db, target.playerId, "report_malicious", now);
      } else {
        recordWarning(db, target.playerId, sessionId, now);
      }
    }
    return { outcome: "reviewed", report: { ...pending, ...review } };
  });
}
