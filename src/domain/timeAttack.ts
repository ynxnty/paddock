import { z } from "zod";
import { BAN_LEVEL } from "./penalty.js";
import type { PenaltyLevel, TaSubmissionStatus } from "./types.js";

/** A submitted lap time in any review status. Once approved, it is a Time Attack Record. */
export interface TaSubmission {
  id: number;
  courseId: string;
  courseName: string;
  playerId: number;
  discordUserId: string;
  ign: string;
  timeMs: number;
  videoUrl: string;
  status: TaSubmissionStatus;
  submittedAt: number;
  reviewedByDiscordId: string | null;
  reason: string | null;
}

const LAP_TIME = /^(?:(\d{1,2}):)?([0-5]\d)\.(\d{3})$/;

/** Reads a lap time such as `1:54.321` as milliseconds. Returns null when it is not one. */
export function parseLapTime(input: string): number | null {
  const match = LAP_TIME.exec(input.trim());
  if (match === null) {
    return null;
  }
  const [, minutes = "0", seconds, millis] = match;
  const timeMs = Number(minutes) * 60_000 + Number(seconds) * 1000 + Number(millis);
  return timeMs === 0 ? null : timeMs;
}

export function formatLapTime(timeMs: number): string {
  const minutes = Math.floor(timeMs / 60_000);
  const seconds = String(Math.floor(timeMs / 1000) % 60).padStart(2, "0");
  return `${minutes}:${seconds}.${String(timeMs % 1000).padStart(3, "0")}`;
}

const youTubeUrlSchema = z
  .url({ protocol: /^https?$/ })
  .transform((input) => new URL(input))
  .transform((url, ctx) => {
    const videoId = readVideoId(url);
    if (videoId === null) {
      ctx.addIssue({ code: "custom", message: "Not a YouTube video" });
      return z.NEVER;
    }
    // Keep the start position, because Staff open the link at the lap to review.
    const start = url.searchParams.get("t");
    const suffix = start !== null && /^[\dhms]+$/.test(start) ? `&t=${start}` : "";
    return `https://www.youtube.com/watch?v=${videoId}${suffix}`;
  });

/** Returns the canonical link of a YouTube video, or null when the input does not point to one. */
export function normalizeYouTubeUrl(input: string): string | null {
  return youTubeUrlSchema.safeParse(input.trim()).data ?? null;
}

function readVideoId(url: URL): string | null {
  const [first, second] = url.pathname.split("/").slice(1);
  let id: string | null | undefined;
  if (url.hostname === "youtu.be") {
    id = first;
  } else if (/^(?:www\.|m\.)?youtube\.com$/.test(url.hostname)) {
    id =
      first === "watch"
        ? url.searchParams.get("v")
        : first === "shorts" || first === "live"
          ? second
          : null;
  }
  return id && /^[\w-]{11}$/.test(id) ? id : null;
}

export type SubmissionObstacle = "banned" | "already_pending" | "not_faster";

/** Why a Player may not submit this time for a Course (INV-TA-01, INV-TA-02), or null if they may. */
export function findSubmissionObstacle(candidate: {
  penaltyLevel: PenaltyLevel;
  hasPending: boolean;
  bestApprovedMs: number | null;
  timeMs: number;
}): SubmissionObstacle | null {
  if (candidate.penaltyLevel === BAN_LEVEL) {
    return "banned";
  }
  if (candidate.hasPending) {
    return "already_pending";
  }
  return candidate.bestApprovedMs !== null && candidate.timeMs >= candidate.bestApprovedMs
    ? "not_faster"
    : null;
}
