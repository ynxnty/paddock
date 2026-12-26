import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  advanceMapRotation,
  advanceMatchmaking,
  confirmReady,
  joinQueue,
  leaveQueue,
  Outbox,
  PanelPublisher,
  registerPlayer,
  runRotationAction,
  setPenaltyLevel,
} from "../../src/app/index.js";
import { type DatabaseHandle, findPlayerPenalty } from "../../src/db/index.js";
import type { PenaltyLevel } from "../../src/domain/index.js";
import { FakeDiscord, openInitializedDatabase } from "../support/app.js";

const SATURDAY = Date.parse("2026-12-26T12:00:00+09:00");
const MONDAY = Date.parse("2026-12-28T00:00:00+09:00");
const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const PLAYER_COUNT = 3;

describe("matchmaking", () => {
  let handle: DatabaseHandle;
  let discord: FakeDiscord;
  let outbox: Outbox;
  let now: number;

  beforeEach(() => {
    handle = openInitializedDatabase();
    discord = new FakeDiscord();
    now = SATURDAY;
    outbox = new Outbox({
      dbHandle: handle,
      gateway: discord,
      panels: new PanelPublisher({
        dbHandle: handle,
        gateway: discord,
        channelIds: { queue: "queue-ch", rotation: "rotation-ch", ta_ranking: "ta-ch" },
        sessionPlayerCount: PLAYER_COUNT,
        taRankingLimit: 10,
      }),
      onEffectFailure: () => {},
      clock: () => now,
    });
    // Registered in reverse, so that Player IDs never agree with the order of joining.
    for (const id of ["h", "g", "f", "e", "d", "c", "b", "a"]) {
      registerPlayer(handle, id, id.toUpperCase(), now);
    }
  });
  afterEach(() => {
    handle.sqlite.close();
  });

  const join = (id: string) => joinQueue(handle, PLAYER_COUNT, id, now);
  const joinAll = (ids: string) => [...ids].map((id) => join(id).outcome);
  const leave = (id: string) => leaveQueue(handle, id, now).outcome;
  const ready = (sessionId: number, ids: string) =>
    [...ids].map((id) => confirmReady(handle, sessionId, id, now));
  /** What the polling worker does on every tick. */
  const tick = async () => {
    advanceMatchmaking(handle, PLAYER_COUNT, now);
    await outbox.processDue();
  };
  const penalize = (playerId: string, level: PenaltyLevel) =>
    setPenaltyLevel(
      handle,
      { targetId: playerId, level, reason: null, staffDiscordId: "staff" },
      now,
    );
  const sessions = async () => {
    await outbox.processDue();
    return [...discord.threads.values()].map(({ sessionId, members, view }) => ({
      sessionId,
      members: [...members].sort().join(""),
      state: view?.state,
    }));
  };
  const shownCourses = async (threadId: string) => {
    await outbox.processDue();
    return discord.threads.get(threadId)?.view?.courses.map((course) => course.name);
  };

  it("turns_away_unregistered_restricted_cooling_down_and_already_active_players", async () => {
    expect(join("stranger")).toEqual({ outcome: "not_registered" });

    penalize("P0001", 2);
    expect(join("h")).toEqual({
      outcome: "restricted",
      level: 2,
      restrictedUntil: now + 24 * 60 * MINUTE,
    });
    penalize("P0001", 5);
    expect(join("h")).toEqual({ outcome: "restricted", level: 5, restrictedUntil: null });

    joinAll("abc");
    await outbox.processDue();
    expect(join("a")).toEqual({ outcome: "in_session", sessionId: 1 });
    ready(1, "ab");
    now += 3 * MINUTE;
    await tick();
    expect(join("c")).toEqual({ outcome: "cooldown", until: now + MINUTE });

    now += MINUTE - 1;
    expect(join("c").outcome).toBe("cooldown");
    now += 1;
    expect(join("c").outcome).toBe("matched");
  });

  it("keeps_a_player_in_a_confirmed_session_out_of_the_queue", () => {
    joinAll("abc");
    ready(1, "abc");
    now += 60 * MINUTE;
    advanceMatchmaking(handle, PLAYER_COUNT, now);
    expect(joinAll("abc")).toEqual(["in_session", "in_session", "in_session"]);
  });

  it("queues_a_player_once_and_lets_them_leave", () => {
    expect(join("a")).toEqual({ outcome: "joined", waitingCount: 1 });
    expect(join("a")).toEqual({ outcome: "already_queued" });
    expect(join("b")).toEqual({ outcome: "joined", waitingCount: 2 });
    expect(leave("a")).toBe("left");
    expect(leave("a")).toBe("not_queued");
    expect(leave("stranger")).toBe("not_queued");
    expect(join("c")).toEqual({ outcome: "joined", waitingCount: 2 });
  });

  it("starts_concurrent_sessions_in_joining_order_and_keeps_recruiting", async () => {
    expect(joinAll("abcdefg")).toEqual([
      "joined",
      "joined",
      "matched",
      "joined",
      "joined",
      "matched",
      "joined",
    ]);
    ready(2, "def");

    expect(await sessions()).toEqual([
      { sessionId: 1, members: "abc", state: "READY_CHECK" },
      { sessionId: 2, members: "def", state: "HOST_VOTE" },
    ]);
    const queuePanel = [...discord.messages.values()].find(({ view }) => view.key === "queue");
    expect(queuePanel?.view).toMatchObject({ waitingCount: 1 });
  });

  it("moves_to_host_vote_only_when_every_participant_confirms", async () => {
    joinAll("abc");
    expect(ready(1, "aa")).toEqual([
      { outcome: "confirmed", readyCount: 1, playerCount: 3 },
      { outcome: "already_confirmed" },
    ]);
    expect(ready(1, "d")).toEqual([{ outcome: "not_participant" }]);
    ready(1, "b");
    expect((await sessions())[0]?.state).toBe("READY_CHECK");

    now += 3 * MINUTE - 1;
    expect(ready(1, "c")).toEqual([{ outcome: "confirmed", readyCount: 3, playerCount: 3 }]);
    expect((await sessions())[0]?.state).toBe("HOST_VOTE");
    expect(ready(1, "c")).toEqual([{ outcome: "closed" }]);
    expect(ready(99, "c")).toEqual([{ outcome: "closed" }]);
  });

  it("does_not_accept_a_confirmation_after_three_minutes", () => {
    joinAll("abc");
    now += 3 * MINUTE;
    expect(ready(1, "a")).toEqual([{ outcome: "closed" }]);
  });

  it("returns_confirmed_players_to_the_front_after_a_timeout_and_matches_them_at_once", async () => {
    joinAll("abc");
    joinAll("de");
    ready(1, "ab");
    await outbox.processDue();
    now += 3 * MINUTE;
    await tick();

    expect(await sessions()).toEqual([
      { sessionId: 1, members: "abc", state: "CANCELLED" },
      { sessionId: 2, members: "abd", state: "READY_CHECK" },
    ]);
    expect(leave("e")).toBe("left");
  });

  it("does_not_raise_the_penalty_level_of_a_player_who_missed_the_ready_check", async () => {
    joinAll("abc");
    await outbox.processDue();
    now += 3 * MINUTE;
    await tick();
    expect(findPlayerPenalty(handle.db, 8)?.state.level).toBe(0); // a
    expect(join("a").outcome).toBe("cooldown");
    now += MINUTE;
    expect(joinAll("abc")).toEqual(["joined", "joined", "matched"]);
  });

  it("deletes_the_thread_of_a_cancelled_session_five_minutes_later", async () => {
    joinAll("abc");
    await outbox.processDue();
    now += 3 * MINUTE;
    await tick();
    // A restart retries every recorded effect at once, which must not cut the grace period short.
    outbox.recover();
    now += 5 * MINUTE - 1;
    await tick();
    expect(discord.deletedThreads).toEqual([]);

    now += 1;
    await tick();
    now += MINUTE;
    await tick();
    expect(discord.deletedThreads).toEqual(["thread-1"]);
  });

  it("opens_the_thread_once_discord_recovers", async () => {
    discord.offline = true;
    joinAll("abc");
    await outbox.processDue();
    expect(discord.threads.size).toBe(0);

    discord.offline = false;
    now += 15 * SECOND;
    expect(await sessions()).toEqual([{ sessionId: 1, members: "abc", state: "READY_CHECK" }]);
  });

  it("deletes_a_thread_whose_players_could_never_be_invited", async () => {
    discord.invitesFail = true;
    joinAll("abc");
    await outbox.processDue();
    expect(await sessions()).toEqual([{ sessionId: 1, members: "", state: undefined }]);

    now += 3 * MINUTE;
    await tick();
    now += 5 * MINUTE;
    await tick();
    expect(discord.deletedThreads).toContain("thread-1");
  });

  it("puts_everyone_back_without_a_cooldown_when_the_ready_check_never_reached_them", async () => {
    discord.offline = true;
    joinAll("abc");
    await outbox.processDue();
    now += 3 * MINUTE;
    advanceMatchmaking(handle, PLAYER_COUNT, now);
    discord.offline = false;
    outbox.recover();

    expect(await sessions()).toEqual([{ sessionId: 2, members: "abc", state: "READY_CHECK" }]);
  });

  it("opens_the_thread_of_one_session_while_another_one_hangs", async () => {
    const open = discord.openSessionThread.bind(discord);
    let release = () => {};
    const hang = new Promise<void>((resolve) => {
      release = resolve;
    });
    discord.openSessionThread = async (sessionId) => {
      if (sessionId === 1) {
        await hang;
      }
      return open(sessionId);
    };
    joinAll("abcdef");
    const delivery = outbox.processDue();
    await expect.poll(() => discord.threads.get("thread-2")?.view?.state).toBe("READY_CHECK");
    release();
    await delivery;
    expect(discord.threads.size).toBe(2);
  });

  it("removes_a_player_restricted_while_waiting_instead_of_matching_them", async () => {
    joinAll("ab");
    penalize("P0008", 2); // a
    expect(join("c")).toEqual({ outcome: "joined", waitingCount: 2 });
    await outbox.processDue();
    expect(discord.notifications.filter((notice) => notice.startsWith("a:"))).toHaveLength(2);

    expect(join("d").outcome).toBe("matched");
    expect(await sessions()).toEqual([{ sessionId: 1, members: "bcd", state: "READY_CHECK" }]);
  });

  it("keeps_the_courses_of_a_session_across_a_weekly_rollover_and_a_reroll", async () => {
    now = MONDAY - MINUTE;
    advanceMapRotation(handle, now);
    joinAll("abc");
    const before = await shownCourses("thread-1");
    expect(before).toHaveLength(3);

    now = MONDAY;
    advanceMapRotation(handle, now);
    ready(1, "a");
    expect(await shownCourses("thread-1")).toEqual(before);

    const rotation = await runRotationAction({ dbHandle: handle, outbox }, "reroll", now);
    ready(1, "bc");
    expect(await shownCourses("thread-1")).toEqual(before);

    joinAll("def");
    const current = rotation.current.map((course) => course.name);
    expect(await shownCourses("thread-2")).toEqual(current);
  });

  it("uses_the_new_week_from_midnight_even_before_the_next_polling_tick", async () => {
    now = MONDAY - 1;
    const { next } = await runRotationAction({ dbHandle: handle, outbox }, "view", now);
    now = MONDAY;
    joinAll("abc");
    expect(await shownCourses("thread-1")).toEqual(next.map((course) => course.name));
  });
});
