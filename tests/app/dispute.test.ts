import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  advanceMatchmaking,
  advanceSessions,
  approveResults,
  checkDispute,
  confirmReady,
  declareRank,
  fileDispute,
  finishRace,
  getPlayerStatus,
  joinQueue,
  Outbox,
  PanelPublisher,
  proposeDnf,
  registerPlayer,
  resolveDispute,
  submitProof,
  submitRoomId,
  voteForCourse,
} from "../../src/app/index.js";
import { type DatabaseHandle, findPlayer, findPlayerPenalty } from "../../src/db/index.js";
import type { DisputeResolution } from "../../src/domain/index.js";
import { FakeDiscord, openInitializedDatabase } from "../support/app.js";

const START = Date.parse("2026-12-26T12:00:00+09:00");
const MINUTE = 60_000;
/** Registered in this order, so their Player IDs are P0001 to P0006. */
const PLAYERS = ["a", "b", "c", "d", "e", "f"];
const RANKS = "P0002 P0001 P0003 P0004 DNF P0005 P0006";
const IMAGE = {
  url: "https://cdn.discordapp.com/result.png",
  fileName: "result.png",
  contentType: "image/png",
  bytes: 1000,
};

describe("dispute", () => {
  let handle: DatabaseHandle;
  let discord: FakeDiscord;
  let outbox: Outbox;
  let now: number;
  let host: string;

  /** Every test starts in RACING. */
  beforeEach(async () => {
    handle = openInitializedDatabase();
    discord = new FakeDiscord();
    now = START;
    outbox = new Outbox({
      dbHandle: handle,
      gateway: discord,
      panels: new PanelPublisher({
        dbHandle: handle,
        gateway: discord,
        channelIds: { queue: "queue-ch", rotation: "rotation-ch", ta_ranking: "ta-ch" },
        sessionPlayerCount: PLAYERS.length,
        taRankingLimit: 10,
      }),
      onEffectFailure: () => {},
      clock: () => now,
    });
    for (const id of PLAYERS) {
      registerPlayer(handle, id, id.toUpperCase(), now);
      joinQueue(handle, PLAYERS.length, id, now);
    }
    await outbox.processDue();
    for (const id of PLAYERS) {
      confirmReady(handle, 1, id, now);
    }
    const { courses, hostDiscordId } = await shown();
    for (const id of PLAYERS) {
      voteForCourse(handle, 1, id, courses[0]?.id ?? "", now);
    }
    host = hostDiscordId ?? "";
    submitRoomId(handle, 1, host, "1234567890123456", now);
  });
  afterEach(() => {
    handle.sqlite.close();
  });

  /** What the polling worker does on every tick. */
  const tick = async () => {
    advanceMatchmaking(handle, PLAYERS.length, now);
    advanceSessions(handle, now);
    await outbox.processDue();
  };
  /** What the Players see in the thread. */
  const shown = async () => {
    await outbox.processDue();
    const view = discord.threads.get("thread-1")?.view;
    if (view === undefined) {
      throw new Error("The Session has no message");
    }
    return view;
  };
  const playerId = (id: string) => findPlayer(handle.db, id)?.id ?? 0;
  const startSubmitting = () => finishRace(handle, 1, host, now);
  const declareAll = () =>
    PLAYERS.map((id, index) => declareRank(handle, 1, id, index + 1, now).outcome);
  const prove = () => submitProof(handle, "thread-1", "a", IMAGE, now).outcome;
  const approve = (id: string) => approveResults(handle, 1, id, now).outcome;
  const markDnf = (id: string) => proposeDnf(handle, 1, host, playerId(id), now).outcome;
  const dispute = (id = "a", reason = "ロビーが落ちた") =>
    fileDispute(handle, 1, id, reason, now).outcome;
  const resolve = (action: DisputeResolution, ranks: string | null = null, sessionId = 1) =>
    resolveDispute(handle, { sessionId, action, ranks, staffDiscordId: "staff" }, now);
  const mmrs = () => PLAYERS.map((id) => getPlayerStatus(handle, id)?.mmr);
  const penaltyLevels = () =>
    PLAYERS.map((id) => findPlayerPenalty(handle.db, playerId(id))?.state.level);
  const UNRATED = PLAYERS.map(() => 1500);
  const UNPUNISHED = PLAYERS.map(() => 0);

  it("lets_one_participant_hand_the_race_over_to_staff_with_a_reason", async () => {
    registerPlayer(handle, "outsider", "OUT", now);
    expect(checkDispute(handle, 1, "outsider", now).outcome).toBe("not_participant");
    expect(dispute("outsider")).toBe("not_participant");
    expect((await shown()).state).toBe("RACING");

    expect(checkDispute(handle, 1, "b", now).outcome).toBe("allowed");
    expect(dispute("b", "ロビーが落ちた")).toBe("disputed");
    expect(await shown()).toMatchObject({ state: "DISPUTED", expiresAt: null });
    expect(discord.staffNotices).toEqual([
      expect.stringMatching(/#1.*<@b>.*<#thread-1>.*ロビーが落ちた/s),
    ]);

    expect(checkDispute(handle, 1, "c", now).outcome).toBe("closed");
    expect(dispute("c")).toBe("closed");
    expect(discord.staffNotices).toHaveLength(1);
  });

  it("locks_the_results_and_keeps_the_thread_until_staff_decide", async () => {
    startSubmitting();
    declareAll();
    prove();
    approve("a");
    expect(dispute()).toBe("disputed");

    expect(declareRank(handle, 1, "a", 2, now).outcome).toBe("closed");
    expect(markDnf("b")).toBe("closed");
    expect(approve("b")).toBe("closed");
    now += 7 * 24 * 60 * MINUTE;
    await tick();
    expect(await shown()).toMatchObject({
      state: "DISPUTED",
      participants: PLAYERS.map((_, index) => ({ declaredRank: index + 1, isDnf: false })),
    });
    expect(discord.deletedThreads).toEqual([]);
    expect(mmrs()).toEqual(UNRATED);
  });

  it("finalizes_with_the_table_given_by_staff", async () => {
    startSubmitting();
    declareAll();
    prove();
    dispute();
    now += MINUTE;
    expect(resolve("finalize", RANKS)).toEqual({ outcome: "resolved" });

    const view = await shown();
    expect(view).toMatchObject({ state: "COMPLETED", expiresAt: now + 20 * MINUTE });
    expect(view.participants.map(({ declaredRank, isDnf }) => [declaredRank, isDnf])).toEqual([
      [2, false],
      [1, false],
      [3, false],
      [4, false],
      [null, true],
      [null, true],
    ]);
    const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = mmrs();
    expect([b, a, c, d, e]).toEqual([b, a, c, d, e].toSorted((x, y) => y - x));
    expect(e).toBe(f);
    expect(e).toBeLessThan(d);
    expect(getPlayerStatus(handle, "b")).toMatchObject({ wins: 1, lastRacedAt: now });
    expect(getPlayerStatus(handle, "a")?.wins).toBe(0);
    expect(penaltyLevels()).toEqual([0, 0, 0, 0, 1, 1]);
    expect(discord.adminLogs).toEqual([expect.stringMatching(/<@staff>.*#1.*P0002.*DNF/s)]);

    const settled = mmrs();
    expect(resolve("finalize", RANKS)).toEqual({ outcome: "not_disputed", state: "COMPLETED" });
    expect(resolve("void")).toEqual({ outcome: "not_disputed", state: "COMPLETED" });
    expect(mmrs()).toEqual(settled);
    now += 20 * MINUTE;
    await tick();
    expect(discord.deletedThreads).toEqual(["thread-1"]);
  });

  it("settles_nothing_without_a_valid_table_and_a_proof", async () => {
    dispute();
    expect(resolve("finalize", RANKS)).toEqual({ outcome: "no_proof" });
    // Otherwise a Session disputed before anyone had a screenshot could never be finalized.
    expect(prove()).toBe("submitted");
    await outbox.processDue();
    expect(discord.archivedProofs).toHaveLength(1);

    expect(resolve("finalize")).toEqual({ outcome: "ranks_required" });
    expect(resolve("finalize", "P0001 P0002")).toMatchObject({
      outcome: "invalid_ranks",
      problems: { missingPlayerIds: [3, 4, 5, 6] },
    });
    expect(await shown()).toMatchObject({ state: "DISPUTED", submission: { proofCount: 1 } });
    expect(mmrs()).toEqual(UNRATED);
    expect(discord.adminLogs).toEqual([]);
    expect(resolve("finalize", RANKS)).toEqual({ outcome: "resolved" });
  });

  it("reopens_the_submission_without_approvals_and_with_a_new_deadline", async () => {
    startSubmitting();
    declareAll();
    prove();
    for (const id of ["a", "b", "c"]) {
      approve(id);
    }
    dispute();
    now += 60 * MINUTE;
    expect(resolve("reopen")).toEqual({ outcome: "resolved" });

    expect(await shown()).toMatchObject({
      state: "SUBMITTING",
      expiresAt: now + 30 * MINUTE,
      submission: { approval: { count: 0 }, isApprovable: true },
    });
    expect(discord.adminLogs).toEqual([expect.stringMatching(/<@staff>.*#1/s)]);
    expect(approve("d")).toBe("approved");
    now += 30 * MINUTE;
    await tick();
    expect((await shown()).state).toBe("DISPUTED");
  });

  it("lets_the_players_correct_a_reopened_table_that_has_too_many_dnfs", async () => {
    startSubmitting();
    const others = PLAYERS.filter((id) => id !== host);
    const [one = "", two = "", three = "", four = ""] = others;
    expect([one, two, three].map(markDnf)).toEqual(["marked", "marked", "disputed"]);
    resolve("reopen");

    // Declaring a rank never reduces the finishers, so it is no reason to go back to Staff.
    declareRank(handle, 1, host, 1, now);
    expect((await shown()).state).toBe("SUBMITTING");
    expect(markDnf(four)).toBe("disputed");
    resolve("reopen");
    declareRank(handle, 1, four, 4, now);
    declareRank(handle, 1, three, 3, now);
    expect((await shown()).state).toBe("SUBMITTING");
  });

  it("voids_the_session_without_rating_or_penalty_changes", async () => {
    startSubmitting();
    markDnf("a");
    prove();
    dispute("b");
    now += MINUTE;
    expect(resolve("void")).toEqual({ outcome: "resolved" });

    expect(await shown()).toMatchObject({
      state: "CANCELLED",
      cancellation: "voided",
      expiresAt: now + 5 * MINUTE,
    });
    expect(mmrs()).toEqual(UNRATED);
    expect(penaltyLevels()).toEqual(UNPUNISHED);
    expect(joinQueue(handle, PLAYERS.length, "a", now).outcome).toBe("joined");
    now += 5 * MINUTE;
    await tick();
    expect(discord.deletedThreads).toEqual(["thread-1"]);
  });

  it("resolves_only_disputed_sessions", () => {
    for (const action of ["finalize", "reopen", "void"] as const) {
      expect(resolve(action, RANKS)).toEqual({ outcome: "not_disputed", state: "RACING" });
      expect(resolve(action, RANKS, 99)).toEqual({ outcome: "not_found" });
    }
  });
});
