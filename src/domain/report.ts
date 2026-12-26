import { z } from "zod";
import type { ReportCategory, ReportStatus } from "./types.js";

export interface Report {
  id: number;
  sessionId: number;
  category: ReportCategory;
  videoUrl: string;
  status: ReportStatus;
  createdAt: number;
  reviewedByDiscordId: string | null;
  /** For Staff only: never reveal it to the target. */
  reporter: ReportParty;
  target: ReportParty;
}

export interface ReportParty {
  playerId: number;
  discordUserId: string;
  ign: string;
}

const REPORT_WINDOW_MS = 48 * 60 * 60 * 1000;

/** The most that a field of a Discord embed can hold. */
const VIDEO_URL_MAX_LENGTH = 1024;

const videoUrlSchema = z
  .url({ protocol: /^https?$/ })
  .transform((input) => new URL(input).href)
  .pipe(z.string().max(VIDEO_URL_MAX_LENGTH));

/** Returns the web link in its encoded form, or null when the input is not one. */
export function normalizeVideoUrl(input: string): string | null {
  return videoUrlSchema.safeParse(input.trim()).data ?? null;
}

export type ReportObstacle =
  | "not_participant"
  | "self_report"
  | "target_not_participant"
  | "not_completed"
  | "expired"
  | "duplicate";

/** Why this Report may not be submitted (INV-MOD-01), or null if it may. */
export function findReportObstacle(candidate: {
  /** Null unless the Session is completed. */
  completedAt: number | null;
  participantIds: readonly number[];
  reporterId: number;
  targetId: number;
  /** The reporter already reported this target in this Session, whatever became of it. */
  isDuplicate: boolean;
  now: number;
}): ReportObstacle | null {
  const { completedAt, participantIds, reporterId, targetId, isDuplicate, now } = candidate;
  if (!participantIds.includes(reporterId)) {
    return "not_participant";
  }
  if (targetId === reporterId) {
    return "self_report";
  }
  if (!participantIds.includes(targetId)) {
    return "target_not_participant";
  }
  if (completedAt === null) {
    return "not_completed";
  }
  if (now - completedAt > REPORT_WINDOW_MS) {
    return "expired";
  }
  return isDuplicate ? "duplicate" : null;
}
