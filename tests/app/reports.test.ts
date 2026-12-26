import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  getPlayerStatus,
  Outbox,
  PanelPublisher,
  registerPlayer,
  reviewReport,
  setPenaltyLevel,
  submitReport,
} from "../../src/app/index.js";
import {
  type DatabaseHandle,
  findPlayerPenalty,
  getActiveSeasonId,
  insertSession,
  listParticipants,
  markSessionCompleted,
  saveFinalResult,
  saveSessionState,
  schema,
} from "../../src/db/index.js";
import type { ReportCategory, SessionState } from "../../src/domain/index.js";
import { FakeDiscord, openInitializedDatabase } from "../support/app.js";

const ALICE = "200000000000000001";
const BOB = "200000000000000002";
const CAROL = "200000000000000003";
const OUTSIDER = "200000000000000004";
const STAFF = "200000000000000009";
const VIDEO = "https://youtu.be/dQw4w9WgXcQ";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const COMPLETED_AT = Date.UTC(2027, 0, 1);

describe("session_reports", () => {
  let handle: DatabaseHandle;
  let discord: FakeDiscord;
  let now: number;

  beforeEach(() => {
    handle = openInitializedDatabase();
    discord = new FakeDiscord();
    now = COMPLETED_AT + HOUR;
    for (const [id, ign] of [
      [ALICE, "Alice"],
      [BOB, "Bob"],
      [CAROL, "Carol"],
      [OUTSIDER, "Outsider"],
    ] as const) {
      registerPlayer(handle, id, ign, 0);
    }
    createSession("COMPLETED");
  });
  afterEach(() => {
    handle.sqlite.close();
  });

  /** A Session of Alice, Bob, and Carol. */
  const createSession = (state: SessionState): number => {
    const { db } = handle;
    const session = {
      seasonId: getActiveSeasonId(db),
      courseIds: ["spa", "suzuka", "fuji"],
      playerIds: [1, 2, 3],
      expiresAt: COMPLETED_AT,
    };
    const id = insertSession(db, session, COMPLETED_AT - HOUR);
    saveSessionState(db, id, state, null);
    if (state === "COMPLETED") {
      markSessionCompleted(db, id, COMPLETED_AT);
    }
    return id;
  };
  const submit = (
    reporter: string,
    targetId: string,
    {
      sessionId = 1,
      category = "malicious",
      videoUrl = VIDEO,
    }: { sessionId?: number; category?: ReportCategory; videoUrl?: string } = {},
  ) =>
    submitReport(
      handle,
      { sessionId, reporterDiscordId: reporter, targetId, category, videoUrl },
      now,
    ).outcome;
  const review = (reportId: number, verdict: "APPROVED" | "REJECTED", staffDiscordId = STAFF) =>
    reviewReport(handle, { reportId, staffDiscordId, verdict }, now);
  const setLevel = (level: 3, at: number) =>
    setPenaltyLevel(handle, { targetId: "P0002", level, reason: null, staffDiscordId: STAFF }, at);
  const penalty = (playerId: number) => findPlayerPenalty(handle.db, playerId)?.state;
  const history = () =>
    handle.db
      .select()
      .from(schema.penaltyEvents)
      .all()
      .map((event) => [event.playerId, event.source, event.delta, event.levelAfter]);
  const deliver = () =>
    new Outbox({
      dbHandle: handle,
      gateway: discord,
      panels: new PanelPublisher({
        dbHandle: handle,
        gateway: discord,
        channelIds: { queue: "q", rotation: "r", ta_ranking: "t" },
        sessionPlayerCount: 3,
        taRankingLimit: 10,
      }),
      onEffectFailure: (_failure, error) => {
        throw error;
      },
      clock: () => now,
    }).processDue();

  it("sends_an_accepted_report_to_staff_and_tells_nobody_else", async () => {
    expect(submit(ALICE, "p0002")).toBe("submitted");
    await deliver();

    expect(discord.reportReviews).toEqual([
      {
        id: 1,
        sessionId: 1,
        category: "malicious",
        videoUrl: VIDEO,
        status: "PENDING",
        createdAt: now,
        reviewedByDiscordId: null,
        reporter: { playerId: 1, discordUserId: ALICE, ign: "Alice" },
        target: { playerId: 2, discordUserId: BOB, ign: "Bob" },
      },
    ]);
    expect(discord.notifications).toEqual([]);
  });

  it("rejects_outsiders_self_reports_and_targets_outside_the_session", async () => {
    expect(submit(OUTSIDER, "P0002")).toBe("not_participant");
    expect(submit("200000000000000099", "P0002")).toBe("not_participant");
    expect(submit(ALICE, "P0001")).toBe("self_report");
    expect(submit(ALICE, "P0004")).toBe("target_not_participant");
    expect(submit(ALICE, "Bob")).toBe("target_not_participant");
    await deliver();
    expect(discord.reportReviews).toEqual([]);
  });

  it("rejects_reports_later_than_48_hours_after_completion", () => {
    now = COMPLETED_AT + 48 * HOUR + 1;
    expect(submit(ALICE, "P0002")).toBe("expired");
    now = COMPLETED_AT + 48 * HOUR;
    expect(submit(ALICE, "P0002")).toBe("submitted");
  });

  it("accepts_reports_only_about_completed_sessions", () => {
    for (const state of ["RACING", "DISPUTED", "CANCELLED"] as const) {
      expect(submit(ALICE, "P0002", { sessionId: createSession(state) })).toBe("not_completed");
    }
    expect(submit(ALICE, "P0002", { sessionId: 99 })).toBe("session_not_found");
    expect(submit(ALICE, "P0002", { videoUrl: "動画" })).toBe("invalid_url");
  });

  it("rejects_a_repeated_report_of_the_same_target_in_the_same_session", () => {
    expect(submit(ALICE, "P0002")).toBe("submitted");
    expect(submit(ALICE, "P0002", { category: "unclean" })).toBe("duplicate");
    review(1, "REJECTED");
    expect(submit(ALICE, "P0002")).toBe("duplicate");

    expect(submit(ALICE, "P0003")).toBe("submitted");
    expect(submit(CAROL, "P0002")).toBe("submitted");
    expect(submit(BOB, "P0001")).toBe("submitted");
    expect(submit(ALICE, "P0002", { sessionId: createSession("COMPLETED") })).toBe("submitted");
  });

  it("raises_the_penalty_level_for_malicious_driving_without_touching_mmr", async () => {
    for (const playerId of [1, 2, 3]) {
      const result = { finalRank: playerId, mmrBefore: 1500, mmrAfter: 1600 - playerId * 50 };
      saveFinalResult(handle.db, 1, playerId, result);
    }
    const ratings = () => ({
      statuses: [ALICE, BOB, CAROL].map((id) => getPlayerStatus(handle, id)),
      results: listParticipants(handle.db, 1),
    });
    const before = ratings();
    submit(ALICE, "P0002");
    expect(review(1, "APPROVED")).toMatchObject({
      outcome: "reviewed",
      report: { status: "APPROVED", reviewedByDiscordId: STAFF },
    });

    expect(penalty(2)).toEqual({ level: 1, restrictedUntil: null, lastEventAt: now });
    expect(history()).toEqual([[2, "report_malicious", 1, 1]]);
    expect(ratings()).toEqual(before);
    await deliver();
    expect(discord.notifications).toEqual([
      expect.stringMatching(new RegExp(`^${BOB}:.*悪質妨害`, "s")),
    ]);
  });

  it("only_warns_about_unclean_driving_and_keeps_the_decay_interval", async () => {
    setLevel(3, COMPLETED_AT);
    await deliver();
    discord.notifications.length = 0;
    const before = penalty(2);
    submit(ALICE, "P0002", { category: "unclean" });
    review(1, "APPROVED");

    expect(penalty(2)).toEqual(before);
    expect(history().slice(1)).toEqual([[2, "report_unclean", 0, 3]]);
    await deliver();
    expect(discord.notifications).toEqual([
      expect.stringMatching(new RegExp(`^${BOB}:.*Session #1.*不注意接触`, "s")),
    ]);
    // Who reported stays between the reporter and Staff.
    expect(discord.notifications[0]).not.toMatch(/Alice|P0001|200000000000000001/);
  });

  it("settles_overdue_decay_before_recording_a_warning", () => {
    setLevel(3, COMPLETED_AT - 31 * DAY);
    submit(ALICE, "P0002", { category: "unclean" });
    review(1, "APPROVED");

    expect(history().slice(1)).toEqual([
      [2, "decay", -1, 2],
      [2, "report_unclean", 0, 2],
    ]);
  });

  it("keeps_a_rejected_report_without_any_penalty_or_notice", async () => {
    submit(ALICE, "P0002");
    expect(review(1, "REJECTED")).toMatchObject({
      outcome: "reviewed",
      report: { status: "REJECTED", reviewedByDiscordId: STAFF },
    });

    expect(penalty(2)).toMatchObject({ level: 0 });
    expect(history()).toEqual([]);
    await deliver();
    expect(discord.notifications).toEqual([]);
  });

  it("applies_only_the_first_of_two_verdicts", () => {
    submit(ALICE, "P0002");
    review(1, "APPROVED");
    for (const verdict of ["APPROVED", "REJECTED"] as const) {
      expect(review(1, verdict, "200000000000000008")).toMatchObject({
        outcome: "already_reviewed",
        report: { status: "APPROVED", reviewedByDiscordId: STAFF },
      });
    }
    expect(penalty(2)).toMatchObject({ level: 1 });
    expect(review(99, "APPROVED")).toEqual({ outcome: "not_found" });
  });
});
