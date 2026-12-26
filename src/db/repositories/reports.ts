import { and, eq } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { Report, ReportCategory, ReportStatus } from "../../domain/index.js";
import type { PaddockDatabase } from "../connection.js";
import { players, reports } from "../schema.js";

interface ReportKey {
  sessionId: number;
  reporterPlayerId: number;
  targetPlayerId: number;
}

export function insertReport(
  db: PaddockDatabase,
  report: ReportKey & { category: ReportCategory; videoUrl: string },
  now: number,
): number {
  return db
    .insert(reports)
    .values({ ...report, status: "PENDING" satisfies ReportStatus, createdAt: now })
    .returning({ id: reports.id })
    .get().id;
}

/** Whether the reporter already reported the target in the Session, in any review status. */
export function hasReport(
  db: PaddockDatabase,
  { sessionId, reporterPlayerId, targetPlayerId }: ReportKey,
): boolean {
  const row = db
    .select({ id: reports.id })
    .from(reports)
    .where(
      and(
        eq(reports.sessionId, sessionId),
        eq(reports.reporterPlayerId, reporterPlayerId),
        eq(reports.targetPlayerId, targetPlayerId),
      ),
    )
    .get();
  return row !== undefined;
}

export function findReport(db: PaddockDatabase, id: number): Report | undefined {
  const reporter = alias(players, "reporter");
  const target = alias(players, "target");
  const row = db
    .select({
      id: reports.id,
      sessionId: reports.sessionId,
      category: reports.category,
      videoUrl: reports.videoUrl,
      status: reports.status,
      createdAt: reports.createdAt,
      reviewedByDiscordId: reports.reviewedByDiscordId,
      reporter: {
        playerId: reporter.id,
        discordUserId: reporter.discordUserId,
        ign: reporter.ign,
      },
      target: { playerId: target.id, discordUserId: target.discordUserId, ign: target.ign },
    })
    .from(reports)
    .innerJoin(reporter, eq(reporter.id, reports.reporterPlayerId))
    .innerJoin(target, eq(target.id, reports.targetPlayerId))
    .where(eq(reports.id, id))
    .get();
  // This repository is the only writer of the category and the status.
  return (
    row && {
      ...row,
      category: row.category as ReportCategory,
      status: row.status as ReportStatus,
    }
  );
}

export function saveReportReview(
  db: PaddockDatabase,
  id: number,
  review: { status: Exclude<ReportStatus, "PENDING">; reviewedByDiscordId: string },
): void {
  db.update(reports).set(review).where(eq(reports.id, id)).run();
}
