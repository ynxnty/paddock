import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  initializeDatabase,
  listCourseChoices,
  Outbox,
  PanelPublisher,
  registerPlayer,
  reviewTimeAttack,
  revokeTimeAttack,
  setPenaltyLevel,
  submitTimeAttack,
  updatePlayerIgn,
} from "../../src/app/index.js";
import { type DatabaseHandle, saveRotationWeek, schema } from "../../src/db/index.js";
import { FakeDiscord, openInitializedDatabase, TEST_COURSES } from "../support/app.js";

const ALICE = "200000000000000001";
const BOB = "200000000000000002";
const CAROL = "200000000000000003";
const STAFF = "200000000000000009";
const VIDEO = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
const ROLE = "100000000000000101";

describe("time_attack", () => {
  let handle: DatabaseHandle;
  let discord: FakeDiscord;
  let now: number;

  beforeEach(() => {
    handle = openInitializedDatabase();
    discord = new FakeDiscord();
    now = 1_000_000;
    registerPlayer(handle, ALICE, "Alice", now);
    registerPlayer(handle, BOB, "Bob", now);
    registerPlayer(handle, CAROL, "Carol", now);
    rotateTo(["spa", "suzuka", "fuji"]);
  });
  afterEach(() => {
    handle.sqlite.close();
  });

  const rotateTo = (courseIds: string[]) =>
    saveRotationWeek(handle.db, "current", { weekStartJst: "2026-12-21", courseIds }, now);
  const submit = (discordUserId: string, time: string, course = "spa", videoUrl = VIDEO) =>
    submitTimeAttack(handle, { discordUserId, courseId: course, time, videoUrl }, ++now);
  const approve = (submissionId: number) =>
    reviewTimeAttack(
      handle,
      { submissionId, staffDiscordId: STAFF, decision: { status: "APPROVED" } },
      ++now,
    );
  const reject = (submissionId: number, reason: string) =>
    reviewTimeAttack(
      handle,
      { submissionId, staffDiscordId: STAFF, decision: { status: "REJECTED", reason } },
      ++now,
    );
  const revoke = (submissionId: number, reason: string | null = null) =>
    revokeTimeAttack(handle, { submissionId, staffDiscordId: STAFF, reason }, ++now);
  /** Submits and approves, returning the record ID. */
  const record = (discordUserId: string, time: string, course = "spa"): number => {
    const result = submit(discordUserId, time, course);
    if (result.outcome !== "submitted") {
      throw new Error(result.outcome);
    }
    approve(result.submissionId);
    return result.submissionId;
  };
  const deliver = (limit = 10) =>
    new Outbox({
      dbHandle: handle,
      gateway: discord,
      panels: new PanelPublisher({
        dbHandle: handle,
        gateway: discord,
        channelIds: { queue: "q", rotation: "r", ta_ranking: "t" },
        sessionPlayerCount: 12,
        taRankingLimit: limit,
      }),
      onEffectFailure: (_failure, error) => {
        throw error;
      },
      clock: () => now,
    }).processDue();
  const ranking = () => {
    const view = [...discord.messages.values()].find(({ channelId }) => channelId === "t")?.view;
    if (view?.key !== "ta_ranking" || view.courses === null) {
      return null;
    }
    return view.courses.map(({ name, ranking }) => [
      name,
      ...ranking.map(({ ign, timeMs }) => `${ign} ${timeMs}`),
    ]);
  };
  const statuses = () =>
    handle.db
      .select()
      .from(schema.taSubmissions)
      .all()
      .map((row) => [row.id, row.status, row.reason]);

  it("sends_an_accepted_submission_to_staff_review", async () => {
    expect(submit(ALICE, "1:54.321", "spa", "https://youtu.be/dQw4w9WgXcQ")).toEqual({
      outcome: "submitted",
      submissionId: 1,
      courseName: "Course spa",
      timeMs: 114_321,
    });
    await deliver();

    expect(discord.taReviews).toEqual([
      {
        id: 1,
        courseId: "spa",
        courseName: "Course spa",
        playerId: 1,
        discordUserId: ALICE,
        ign: "Alice",
        timeMs: 114_321,
        videoUrl: VIDEO,
        status: "PENDING",
        submittedAt: now,
        reviewedByDiscordId: null,
        reason: null,
      },
    ]);
  });

  it("rejects_invalid_input_and_unregistered_players_without_saving", () => {
    expect(submit("200000000000000099", "1:54.321").outcome).toBe("not_registered");
    expect(submit(ALICE, "1:54").outcome).toBe("invalid_time");
    expect(submit(ALICE, "1:54.321", "spa", "https://example.com/v").outcome).toBe("invalid_url");
    expect(submit(ALICE, "1:54.321", "nurburgring").outcome).toBe("unknown_course");
    expect(statuses()).toEqual([]);
  });

  it("accepts_any_active_course_but_no_inactive_one", () => {
    const courses = TEST_COURSES.map((course) => ({ ...course, active: course.id !== "monza" }));
    initializeDatabase(handle, { courses }, now);

    expect(submit(ALICE, "1:54.321", "interlagos").outcome).toBe("submitted");
    expect(submit(ALICE, "1:54.321", "monza").outcome).toBe("unknown_course");
    expect(listCourseChoices(handle, "").map(({ id }) => id)).not.toContain("monza");
  });

  it("finds_course_choices_by_id_or_name", () => {
    expect(listCourseChoices(handle, "RED").map(({ id }) => id)).toEqual(["red-bull-ring"]);
    expect(listCourseChoices(handle, "course s").map(({ id }) => id)).toEqual(["spa", "suzuka"]);
  });

  it("rejects_a_second_pending_submission_only_for_the_same_player_and_course", () => {
    submit(ALICE, "1:54.321");
    expect(submit(ALICE, "1:50.000").outcome).toBe("already_pending");
    expect(submit(ALICE, "1:50.000", "fuji").outcome).toBe("submitted");
    expect(submit(BOB, "1:55.000").outcome).toBe("submitted");

    reject(1, "動画が非公開です");
    expect(submit(ALICE, "1:50.000").outcome).toBe("submitted");
  });

  it("rejects_a_time_that_does_not_beat_the_approved_personal_best", () => {
    record(ALICE, "1:54.321");
    expect(submit(ALICE, "1:54.321")).toEqual({ outcome: "not_faster", bestMs: 114_321 });
    expect(submit(ALICE, "1:55.000").outcome).toBe("not_faster");
    expect(submit(ALICE, "1:55.000", "fuji").outcome).toBe("submitted");
    expect(submit(BOB, "1:55.000").outcome).toBe("submitted");
    expect(submit(ALICE, "1:54.320").outcome).toBe("submitted");
  });

  it("blocks_banned_players_but_keeps_their_approved_records", async () => {
    record(ALICE, "1:54.321");
    const setLevel = (level: 4 | 5) =>
      setPenaltyLevel(
        handle,
        { targetId: "P0001", level, reason: null, staffDiscordId: STAFF },
        now,
      );
    setLevel(5);

    expect(submit(ALICE, "1:50.000").outcome).toBe("banned");
    await deliver();
    expect(ranking()?.[0]).toEqual(["Course spa", "Alice 114321"]);
    expect(discord.roleSyncs.at(-1)).toBe(`${ROLE}:${ALICE}`);

    setLevel(4);
    expect(submit(ALICE, "1:50.000").outcome).toBe("submitted");
  });

  it("ranks_each_players_personal_best_and_keeps_the_full_history", async () => {
    record(ALICE, "1:54.321");
    record(BOB, "1:53.000");
    record(ALICE, "1:52.000");
    submit(CAROL, "1:40.000");
    record(CAROL, "2:00.000", "monza");
    await deliver();

    expect(ranking()).toEqual([
      ["Course spa", "Alice 112000", "Bob 113000"],
      ["Course suzuka"],
      ["Course fuji"],
    ]);
    expect(statuses().filter(([, status]) => status === "APPROVED")).toHaveLength(4);
  });

  it("limits_the_ranking_and_follows_the_current_rotation", async () => {
    record(ALICE, "1:54.321");
    record(BOB, "1:53.000");
    record(CAROL, "2:00.000", "monza");
    await deliver(1);
    expect(ranking()?.[0]).toEqual(["Course spa", "Bob 113000"]);

    rotateTo(["monza", "suzuka", "fuji"]);
    discord.messages.clear();
    record(CAROL, "1:59.000", "monza");
    await deliver();
    expect(ranking()?.[0]).toEqual(["Course monza", "Carol 119000"]);
  });

  it("shows_a_changed_ign_in_the_ranking", async () => {
    record(ALICE, "1:54.321");
    await deliver();
    updatePlayerIgn(handle, ALICE, "Alice2", ++now);
    await deliver();
    expect(ranking()?.[0]).toEqual(["Course spa", "Alice2 114321"]);
  });

  it("gives_the_record_holder_role_to_the_earliest_submission_of_the_fastest_time", async () => {
    submit(ALICE, "1:54.321");
    submit(BOB, "1:54.321");
    approve(2);
    await deliver();
    expect(discord.roleSyncs).toEqual([`${ROLE}:${BOB}`]);

    approve(1);
    await deliver();
    expect(discord.roleSyncs.at(-1)).toBe(`${ROLE}:${ALICE}`);
    expect(ranking()?.[0]).toEqual(["Course spa", "Alice 114321", "Bob 114321"]);
  });

  it("tells_the_player_the_result_and_the_rejection_reason", async () => {
    submit(ALICE, "1:54.321");
    submit(BOB, "1:55.000");
    approve(1);
    expect(reject(2, "動画が非公開です")).toMatchObject({
      outcome: "reviewed",
      submission: { status: "REJECTED", reason: "動画が非公開です", reviewedByDiscordId: STAFF },
    });
    await deliver();

    expect(discord.notifications).toEqual([
      expect.stringMatching(new RegExp(`^${ALICE}:.*承認.*Course spa.*1:54\\.321`, "s")),
      expect.stringMatching(new RegExp(`^${BOB}:.*却下.*1:55\\.000.*動画が非公開です`, "s")),
    ]);
    expect(ranking()?.[0]).toEqual(["Course spa", "Alice 114321"]);
  });

  it("applies_only_the_first_of_two_reviews", async () => {
    submit(ALICE, "1:54.321");
    approve(1);
    expect(reject(1, "late")).toMatchObject({
      outcome: "already_reviewed",
      submission: { status: "APPROVED", reason: null },
    });
    expect(approve(99)).toEqual({ outcome: "not_found" });
    await deliver();
    expect(discord.notifications).toHaveLength(1);
  });

  it("revokes_a_record_and_recomputes_the_ranking_and_record_holder", async () => {
    record(ALICE, "1:54.321");
    record(BOB, "1:53.000");
    const revoked = record(ALICE, "1:52.000");
    await deliver();
    expect(discord.roleSyncs.at(-1)).toBe(`${ROLE}:${ALICE}`);

    expect(revoke(revoked, "コースカット")).toMatchObject({ outcome: "revoked" });
    await deliver();

    expect(ranking()?.[0]).toEqual(["Course spa", "Bob 113000", "Alice 114321"]);
    expect(discord.roleSyncs.at(-1)).toBe(`${ROLE}:${BOB}`);
    expect(statuses().at(-1)).toEqual([revoked, "REVOKED", "コースカット"]);
    expect(discord.adminLogs).toEqual([
      expect.stringMatching(new RegExp(`${STAFF}.*#${revoked}.*コースカット`, "s")),
    ]);
    expect(discord.notifications.at(-1)).toMatch(
      new RegExp(`^${ALICE}:.*取り消.*コースカット`, "s"),
    );
    expect(submit(ALICE, "1:53.500").outcome).toBe("submitted");
  });

  it("leaves_nobody_as_record_holder_when_the_only_record_is_revoked", async () => {
    revoke(record(ALICE, "1:54.321"));
    await deliver();
    expect(discord.roleSyncs.at(-1)).toBe(`${ROLE}:null`);
    expect(ranking()?.[0]).toEqual(["Course spa"]);
  });

  it("revokes_only_approved_records_and_only_once", () => {
    submit(ALICE, "1:54.321");
    expect(revoke(1)).toEqual({ outcome: "not_approved", status: "PENDING" });
    expect(revoke(99)).toEqual({ outcome: "not_found" });
    approve(1);
    expect(revoke(1).outcome).toBe("revoked");
    expect(revoke(1)).toEqual({ outcome: "not_approved", status: "REVOKED" });
  });
});
