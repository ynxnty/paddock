import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  advanceMatchmaking,
  advanceSessions,
  checkRoomIdEntry,
  confirmReady,
  declineHost,
  finishRace,
  joinQueue,
  Outbox,
  PanelPublisher,
  registerPlayer,
  requestHostChange,
  submitRoomId,
  volunteerAsHost,
  voteForCancellation,
  voteForCourse,
} from "../../src/app/index.js";
import { type DatabaseHandle, findPlayer, findPlayerPenalty } from "../../src/db/index.js";
import { FakeDiscord, openInitializedDatabase } from "../support/app.js";

const START = Date.parse("2026-12-26T12:00:00+09:00");
const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const PLAYERS = ["a", "b", "c", "d", "e"];
/** floor(5 / 2) + 1 */
const MAJORITY = 3;
const ROOM_ID = "1234567890123456";

describe("session_progress", () => {
  let handle: DatabaseHandle;
  let discord: FakeDiscord;
  let outbox: Outbox;
  let now: number;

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
    const thread = discord.threads.get("thread-1");
    if (thread?.view === undefined) {
      throw new Error("The Session has no message");
    }
    return { ...thread.view, posts: thread.posts };
  };
  const host = async () => {
    const { hostDiscordId } = await shown();
    if (hostDiscordId === null) {
      throw new Error("The Session has no Host");
    }
    return hostDiscordId;
  };
  const others = async () => {
    const current = await host();
    return PLAYERS.filter((id) => id !== current);
  };
  const vote = (id: string, courseId: string) => voteForCourse(handle, 1, id, courseId, now);
  const decline = (id: string) => declineHost(handle, 1, id, now).outcome;
  const volunteer = (id: string) => volunteerAsHost(handle, 1, id, now).outcome;
  const requestChange = (id: string) => requestHostChange(handle, 1, id, now);
  const voteCancel = (id: string) => voteForCancellation(handle, 1, id, now);
  const enterRoom = (id: string, roomId = ROOM_ID) => submitRoomId(handle, 1, id, roomId, now);
  const finish = (id: string) => finishRace(handle, 1, id, now);
  const penaltyLevel = (id: string) => {
    const playerId = findPlayer(handle.db, id)?.id ?? 0;
    return findPlayerPenalty(handle.db, playerId)?.state.level;
  };
  const penaltyLevels = () => PLAYERS.map(penaltyLevel);
  const courseIds = async () => (await shown()).courses.map((course) => course.id);

  const reachRoomSetup = async () => {
    const [course = ""] = await courseIds();
    for (const id of PLAYERS) {
      vote(id, course);
    }
  };
  const reachRacing = async () => {
    await reachRoomSetup();
    enterRoom(await host());
  };

  it("draws_a_host_and_offers_the_three_courses_when_everyone_is_ready", async () => {
    const view = await shown();
    expect(view.state).toBe("HOST_VOTE");
    expect(PLAYERS).toContain(view.hostDiscordId);
    expect(view.courses).toHaveLength(3);
    expect(view.expiresAt).toBe(now + 2 * MINUTE);
  });

  it("selects_the_course_as_soon_as_everyone_has_voted_and_counts_only_the_last_vote", async () => {
    const [first = "", second = ""] = await courseIds();
    for (const id of ["a", "b", "c", "d"]) {
      expect(vote(id, first)).toEqual({ outcome: "voted" });
    }
    vote("c", second);
    vote("d", second);
    vote("b", second);
    expect((await shown()).state).toBe("HOST_VOTE");

    vote("e", first);
    expect(await shown()).toMatchObject({
      state: "ROOM_SETUP",
      selectedCourse: { id: second },
      expiresAt: now + 10 * MINUTE,
    });
    expect(vote("e", first)).toEqual({ outcome: "closed" });
  });

  it("turns_away_votes_from_outsiders_and_for_other_courses", async () => {
    const offered = await courseIds();
    registerPlayer(handle, "outsider", "OUT", now);
    expect(vote("outsider", offered[0] ?? "")).toEqual({ outcome: "not_participant" });
    const notOffered = ["suzuka", "fuji", "spa", "monza"].find((id) => !offered.includes(id)) ?? "";
    expect(vote("a", notOffered)).toEqual({ outcome: "unknown_course" });
    expect(voteForCourse(handle, 99, "a", offered[0] ?? "", now)).toEqual({ outcome: "closed" });
  });

  it("selects_a_course_after_two_minutes_even_without_votes", async () => {
    now += 2 * MINUTE - 1;
    await tick();
    expect((await shown()).state).toBe("HOST_VOTE");
    now += 1;
    await tick();
    const view = await shown();
    expect(view.state).toBe("ROOM_SETUP");
    expect(await courseIds()).toContain(view.selectedCourse?.id);
  });

  it("does_not_count_a_vote_that_arrives_after_the_deadline_but_before_the_polling_tick", async () => {
    const [first = "", second = ""] = await courseIds();
    vote("a", first);
    now += 2 * MINUTE;
    expect(vote("b", second)).toEqual({ outcome: "closed" });
    expect(await shown()).toMatchObject({ state: "ROOM_SETUP", selectedCourse: { id: first } });
  });

  it("replaces_a_host_who_declines_with_a_volunteer", async () => {
    const first = await host();
    const [volunteering = "", bystander = ""] = await others();
    expect(volunteer(first)).toBe("already_host");
    expect(volunteer(volunteering)).toBe("volunteered");
    expect(volunteer(volunteering)).toBe("already_volunteered");
    expect(await host()).toBe(first);

    expect(decline(bystander)).toBe("not_host");
    expect(decline(first)).toBe("replaced");
    expect(await host()).toBe(volunteering);
  });

  it("cancels_without_penalties_once_everyone_has_declined_to_host", async () => {
    await reachRoomSetup();
    const declined: string[] = [];
    for (const _ of PLAYERS.slice(1)) {
      declined.push(await host());
      expect(decline(await host())).toBe("replaced");
    }
    expect(new Set([...declined, await host()]).size).toBe(PLAYERS.length);

    expect(decline(await host())).toBe("cancelled");
    expect(await shown()).toMatchObject({ state: "CANCELLED", cancellation: "no_host" });
    expect(penaltyLevels()).toEqual([0, 0, 0, 0, 0]);
  });

  it("draws_someone_who_declined_again_only_after_they_volunteer", async () => {
    const first = await host();
    decline(first);
    const second = await host();
    expect(volunteer(first)).toBe("volunteered");
    decline(second);
    expect(await host()).toBe(first);
  });

  it("replaces_the_host_when_a_majority_requests_it_and_starts_the_count_over", async () => {
    const first = await host();
    const [one = "", two = "", three = ""] = await others();
    expect(requestChange(first)).toEqual({ outcome: "is_host" });
    expect(requestChange(one)).toEqual({ outcome: "recorded", count: 1, needed: MAJORITY });
    expect(requestChange(one)).toEqual({ outcome: "withdrawn", count: 0, needed: MAJORITY });
    requestChange(one);
    requestChange(two);
    expect(await host()).toBe(first);
    expect(requestChange(three)).toEqual({ outcome: "passed" });

    const second = await host();
    expect(second).not.toBe(first);
    expect(requestChange(first)).toEqual({ outcome: "recorded", count: 1, needed: MAJORITY });
  });

  it("gives_a_new_host_the_full_ten_minutes_to_set_up_the_room", async () => {
    await reachRoomSetup();
    const first = await host();
    now += 10 * MINUTE - 1;
    expect(decline(first)).toBe("replaced");
    const second = await host();
    now += 10 * MINUTE - 1;
    await tick();
    expect((await shown()).state).toBe("ROOM_SETUP");
    now += 1;
    await tick();
    expect(penaltyLevel(first)).toBe(0);
    expect(penaltyLevel(second)).toBe(1);
  });

  it("cancels_without_penalties_when_a_majority_agrees_and_deletes_the_thread", async () => {
    expect(voteCancel("a")).toEqual({ outcome: "recorded", count: 1, needed: MAJORITY });
    expect(voteCancel("a")).toEqual({ outcome: "withdrawn", count: 0, needed: MAJORITY });
    voteCancel("a");
    voteCancel("b");
    await reachRoomSetup();
    expect((await shown()).state).toBe("ROOM_SETUP");
    expect(voteCancel("c")).toEqual({ outcome: "passed" });

    expect(await shown()).toMatchObject({ state: "CANCELLED", cancellation: "majority_vote" });
    expect(voteCancel("d")).toEqual({ outcome: "closed" });
    expect(penaltyLevels()).toEqual([0, 0, 0, 0, 0]);
    now += 5 * MINUTE;
    await tick();
    expect(discord.deletedThreads).toEqual(["thread-1"]);
    expect(joinQueue(handle, PLAYERS.length, "a", now).outcome).toBe("joined");
  });

  it("starts_the_race_when_the_host_enters_a_valid_room_id", async () => {
    await reachRoomSetup();
    const [bystander = ""] = await others();
    expect(checkRoomIdEntry(handle, 1, bystander, now)).toEqual({ outcome: "not_host" });
    expect(enterRoom(bystander)).toEqual({ outcome: "not_host" });
    expect(checkRoomIdEntry(handle, 1, await host(), now)).toEqual({ outcome: "allowed" });
    expect(enterRoom(await host(), "1234")).toEqual({ outcome: "invalid" });
    expect((await shown()).state).toBe("ROOM_SETUP");

    expect(enterRoom(await host(), "1234 5678 9012 3456")).toEqual({ outcome: "started" });
    expect(await shown()).toMatchObject({
      state: "RACING",
      roomId: ROOM_ID,
      expiresAt: now + 60 * MINUTE,
    });
    expect(voteCancel("a")).toEqual({ outcome: "closed" });
    expect(decline(await host())).toBe("closed");
  });

  it("lets_the_host_correct_the_room_id_without_extending_the_race", async () => {
    await reachRacing();
    const { expiresAt, posts } = await shown();
    now += MINUTE;
    expect(enterRoom(await host())).toEqual({ outcome: "unchanged" });
    expect((await shown()).posts).toBe(posts);
    expect(enterRoom(await host(), "6543210987654321")).toEqual({ outcome: "corrected" });
    expect(await shown()).toMatchObject({
      state: "RACING",
      roomId: "6543210987654321",
      expiresAt,
      posts: posts + 1,
    });
    expect(enterRoom((await others())[0] ?? "")).toEqual({ outcome: "not_host" });
  });

  it("cancels_after_ten_minutes_without_a_room_and_penalizes_only_the_host", async () => {
    await reachRoomSetup();
    const responsible = await host();
    now += 10 * MINUTE - 1;
    await tick();
    expect((await shown()).state).toBe("ROOM_SETUP");
    now += 1;
    expect(enterRoom(responsible)).toEqual({ outcome: "closed" });
    await tick();

    expect(await shown()).toMatchObject({ state: "CANCELLED", cancellation: "room_timeout" });
    expect(penaltyLevels()).toEqual(PLAYERS.map((id) => (id === responsible ? 1 : 0)));
  });

  it("does_not_penalize_a_host_whom_discord_never_told_about_the_room_setup", async () => {
    await shown();
    now += SECOND;
    discord.offline = true;
    for (const id of PLAYERS) {
      vote(id, "suzuka");
    }
    now += 2 * MINUTE;
    await tick();
    now += 10 * MINUTE;
    await tick();
    discord.offline = false;
    outbox.recover();
    expect((await shown()).state).toBe("CANCELLED");
    expect(penaltyLevels()).toEqual([0, 0, 0, 0, 0]);
  });

  it("lets_the_host_end_the_race_at_any_time", async () => {
    await reachRacing();
    expect(finish(await host())).toEqual({ outcome: "passed" });
    expect(await shown()).toMatchObject({ state: "SUBMITTING", expiresAt: now + 30 * MINUTE });
    expect(finish(await host())).toEqual({ outcome: "closed" });
  });

  it("lets_a_majority_of_the_others_end_the_race_from_ten_minutes_after_the_room_id", async () => {
    await reachRacing();
    const opensAt = now + 10 * MINUTE;
    const [one = "", two = "", three = ""] = await others();
    now = opensAt - 1;
    expect(finish(one)).toEqual({ outcome: "too_early", opensAt });
    now = opensAt;
    expect(finish(one)).toEqual({ outcome: "recorded", count: 1, needed: MAJORITY });
    expect(finish(two)).toEqual({ outcome: "recorded", count: 2, needed: MAJORITY });
    expect((await shown()).state).toBe("RACING");
    expect(finish(three)).toEqual({ outcome: "passed" });
    expect((await shown()).state).toBe("SUBMITTING");
  });

  it("hands_a_race_over_to_staff_after_sixty_minutes_and_keeps_the_thread", async () => {
    await reachRacing();
    now += 60 * MINUTE - 1;
    await tick();
    expect((await shown()).state).toBe("RACING");
    now += 1;
    await tick();
    expect(await shown()).toMatchObject({ state: "DISPUTED", expiresAt: null });
    expect(discord.staffNotices).toEqual([expect.stringMatching(/#1.*<#thread-1>/s)]);
    expect(penaltyLevels()).toEqual([0, 0, 0, 0, 0]);

    now += 7 * 24 * 60 * MINUTE;
    await tick();
    expect((await shown()).state).toBe("DISPUTED");
    expect(discord.staffNotices).toHaveLength(1);
    expect(discord.deletedThreads).toEqual([]);
  });

  it("notifies_the_players_of_every_new_phase_but_not_of_single_votes", async () => {
    const { posts } = await shown();
    vote("a", (await courseIds())[0] ?? "");
    voteCancel("a");
    expect((await shown()).posts).toBe(posts);
    await reachRoomSetup();
    expect((await shown()).posts).toBe(posts + 1);
    decline(await host());
    expect((await shown()).posts).toBe(posts + 2);
    enterRoom(await host());
    expect((await shown()).posts).toBe(posts + 3);
  });
});
