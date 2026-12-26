import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  advanceMatchmaking,
  advanceSessions,
  approveResults,
  confirmReady,
  declareRank,
  finishRace,
  getPlayerStatus,
  joinQueue,
  Outbox,
  PanelPublisher,
  proposeDnf,
  registerPlayer,
  submitProof,
  submitRoomId,
  voteForCourse,
} from "../../src/app/index.js";
import { type DatabaseHandle, findPlayer, findPlayerPenalty } from "../../src/db/index.js";
import { FakeDiscord, openInitializedDatabase } from "../support/app.js";

const START = Date.parse("2026-12-26T12:00:00+09:00");
const MINUTE = 60_000;
/** The quorum is four, so two DNFs still leave enough finishers, and three do not. */
const PLAYERS = ["a", "b", "c", "d", "e", "f"];
const QUORUM = 4;
const IMAGE = {
  url: "https://cdn.discordapp.com/result.png",
  fileName: "result.png",
  contentType: "image/png",
  bytes: 1000,
};

describe("submission", () => {
  let handle: DatabaseHandle;
  let discord: FakeDiscord;
  let outbox: Outbox;
  let now: number;
  let host: string;
  let others: string[];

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
    }
    await reachSubmitting(1);
  });
  afterEach(() => {
    handle.sqlite.close();
  });

  const reachSubmitting = async (sessionId: number) => {
    for (const id of PLAYERS) {
      joinQueue(handle, PLAYERS.length, id, now);
    }
    await outbox.processDue();
    for (const id of PLAYERS) {
      confirmReady(handle, sessionId, id, now);
    }
    const { courses, hostDiscordId } = await shown(sessionId);
    for (const id of PLAYERS) {
      voteForCourse(handle, sessionId, id, courses[0]?.id ?? "", now);
    }
    host = hostDiscordId ?? "";
    others = PLAYERS.filter((id) => id !== host);
    submitRoomId(handle, sessionId, host, "1234567890123456", now);
    finishRace(handle, sessionId, host, now);
  };
  /** What the polling worker does on every tick. */
  const tick = async () => {
    advanceMatchmaking(handle, PLAYERS.length, now);
    advanceSessions(handle, now);
    await outbox.processDue();
  };
  /** What the Players see in the thread. */
  const shown = async (sessionId = 1) => {
    await outbox.processDue();
    const thread = discord.threads.get(`thread-${sessionId}`);
    if (thread?.view === undefined) {
      throw new Error("The Session has no message");
    }
    return { ...thread.view, posts: thread.posts };
  };
  const entry = async (id: string) =>
    (await shown()).participants.find((participant) => participant.discordUserId === id);
  const playerId = (id: string) => findPlayer(handle.db, id)?.id ?? 0;
  const declare = (id: string, rank: number, sessionId = 1) =>
    declareRank(handle, sessionId, id, rank, now).outcome;
  const markDnf = (id: string, target: string) => proposeDnf(handle, 1, id, playerId(target), now);
  const prove = (id = "a", image = IMAGE, sessionId = 1) =>
    submitProof(handle, `thread-${sessionId}`, id, image, now);
  const approve = (id: string, sessionId = 1) => approveResults(handle, sessionId, id, now);
  /** The Players finish in the order given. */
  const declareInOrder = (ids: string[], sessionId = 1) => {
    for (const [index, id] of ids.entries()) {
      declare(id, index + 1, sessionId);
    }
  };
  const approveBy = (ids: string[], sessionId = 1) => {
    for (const id of ids) {
      approve(id, sessionId);
    }
  };
  const status = (id: string) => {
    const found = getPlayerStatus(handle, id);
    if (found === undefined) {
      throw new Error(`${id} is not registered`);
    }
    return found;
  };
  const penaltyLevels = () =>
    PLAYERS.map((id) => findPlayerPenalty(handle.db, playerId(id))?.state.level);

  it("lets_players_declare_any_rank_and_shows_conflicts_and_gaps", async () => {
    expect(declare("a", 1)).toBe("declared");
    expect(declare("b", 1)).toBe("declared");
    expect(await shown()).toMatchObject({
      state: "SUBMITTING",
      submission: { duplicateRanks: [1], missingRanks: [2, 3, 4, 5, 6] },
    });
    expect(declare("b", 2)).toBe("declared");
    expect(declare("b", 2)).toBe("unchanged");
    expect((await shown()).submission.duplicateRanks).toEqual([]);

    expect([0, 7, 1.5, Number.NaN].map((rank) => declare("a", rank))).toEqual(
      Array(4).fill("invalid"),
    );
    registerPlayer(handle, "outsider", "OUT", now);
    expect(declare("outsider", 3)).toBe("not_participant");
  });

  it("marks_a_dnf_at_once_for_the_host_until_the_player_declares_a_rank_again", async () => {
    const [target = "", other = ""] = others;
    declare(target, 3);
    expect(markDnf(host, target)).toEqual({ outcome: "marked" });
    expect(await entry(target)).toMatchObject({ isDnf: true, declaredRank: null });
    expect(markDnf(other, target)).toEqual({ outcome: "already_dnf" });

    expect(declare(target, 3)).toBe("declared");
    expect(await entry(target)).toMatchObject({ isDnf: false, declaredRank: 3 });
    expect(proposeDnf(handle, 1, host, 999, now)).toEqual({ outcome: "unknown_player" });
  });

  it("marks_a_dnf_once_a_majority_of_the_players_votes_for_it", async () => {
    const [target = "", ...voters] = others;
    const [first = "", second = "", third = "", fourth = ""] = voters;
    expect(markDnf(first, target)).toEqual({ outcome: "recorded", count: 1, needed: QUORUM });
    expect(markDnf(first, target)).toEqual({ outcome: "withdrawn", count: 0, needed: QUORUM });
    // Votes against different Players do not add up.
    markDnf(first, second);
    for (const id of [first, second, third]) {
      markDnf(id, target);
    }
    expect(await entry(target)).toMatchObject({ isDnf: false, dnfVotes: { count: 3 } });
    expect(markDnf(fourth, target)).toEqual({ outcome: "marked" });

    declare(target, 1);
    expect(await entry(target)).toMatchObject({ isDnf: false, dnfVotes: { count: 0 } });
    expect(markDnf(first, target)).toMatchObject({ outcome: "recorded", count: 1 });
  });

  it("lets_a_player_admit_their_own_dnf", async () => {
    const [quitter = ""] = others;
    expect(markDnf(quitter, quitter)).toEqual({ outcome: "marked" });
  });

  it("archives_every_result_proof_with_its_session_even_after_an_outage", async () => {
    await outbox.processDue();
    discord.offline = true;
    expect(prove("a")).toEqual({ outcome: "submitted", sessionId: 1 });
    await outbox.processDue();
    expect(discord.archivedProofs).toEqual([]);

    discord.offline = false;
    outbox.recover();
    await outbox.processDue();
    prove("b", { ...IMAGE, url: `${IMAGE.url}?second` });
    await outbox.processDue();
    expect(discord.archivedProofs).toMatchObject([
      { sessionId: 1, submittedByDiscordId: "a", attachmentUrl: IMAGE.url },
      { sessionId: 1, submittedByDiscordId: "b" },
    ]);
    expect((await shown()).submission).toMatchObject({
      proofCount: 2,
      latestProofUrl: `${IMAGE.url}?second`,
    });
  });

  it("accepts_a_proof_only_as_an_image_from_a_participant_in_the_session_thread", async () => {
    await outbox.processDue();
    registerPlayer(handle, "outsider", "OUT", now);
    expect(prove("outsider")).toEqual({ outcome: "not_participant" });
    expect(submitProof(handle, "queue-ch", "a", IMAGE, now)).toEqual({
      outcome: "not_a_session_thread",
    });
    const video = { ...IMAGE, fileName: "clip.mp4", contentType: "video/mp4" };
    expect(prove("a", video)).toEqual({ outcome: "invalid_image" });
    expect((await shown()).submission.proofCount).toBe(0);
  });

  it("refuses_approval_until_the_table_is_valid_and_has_a_proof", async () => {
    declareInOrder(["a", "b", "c", "d", "e"]);
    prove();
    expect(approve("a")).toEqual({ outcome: "not_ready" });
    declare("f", 5);
    expect(approve("a")).toEqual({ outcome: "not_ready" });
    declare("f", 6);
    expect(approve("a")).toEqual({ outcome: "approved", count: 1, needed: QUORUM });
    expect(approve("a")).toEqual({ outcome: "already_approved" });
  });

  it("refuses_approval_without_any_proof", async () => {
    declareInOrder(PLAYERS);
    expect(approve("a")).toEqual({ outcome: "not_ready" });
    prove("b");
    expect(approve("a").outcome).toBe("approved");
  });

  it("clears_every_approval_when_a_rank_or_a_dnf_changes", async () => {
    declareInOrder([...others, host]);
    prove();
    const approvals = async () => (await shown()).submission.approval.count;
    approveBy(others.slice(0, 3));
    expect(await approvals()).toBe(3);
    // Declaring the same rank again, or adding a proof, changes nothing about the table.
    declare(host, 6);
    prove("b");
    expect(await approvals()).toBe(3);

    declare(host, 5);
    expect(await approvals()).toBe(0);
    declare(host, 6);
    expect(await approvals()).toBe(0);

    approveBy(others.slice(0, 3));
    expect(markDnf(host, host)).toEqual({ outcome: "marked" });
    expect(await approvals()).toBe(0);
    approveBy(others.slice(0, 3));
    declare(host, 6);
    expect(await approvals()).toBe(0);
    expect((await shown()).state).toBe("SUBMITTING");
  });

  it("does_not_let_a_dnf_player_approve", async () => {
    const [quitter = "", ...finishers] = others;
    markDnf(host, quitter);
    declareInOrder([host, ...finishers]);
    prove();
    expect(approve(quitter)).toEqual({ outcome: "is_dnf" });
  });

  it("goes_to_staff_as_soon_as_half_of_the_players_are_dnf", async () => {
    const [first = "", second = "", third = ""] = others;
    markDnf(host, first);
    markDnf(host, second);
    expect((await shown()).state).toBe("SUBMITTING");
    expect(markDnf(host, third)).toEqual({ outcome: "disputed" });

    expect(await shown()).toMatchObject({ state: "DISPUTED", expiresAt: null });
    expect(discord.staffNotices).toEqual([expect.stringMatching(/#1.*完走者.*<#thread-1>/s)]);
    expect(declare(first, 1)).toBe("closed");
    expect(prove()).toEqual({ outcome: "closed" });
    expect(penaltyLevels()).toEqual(PLAYERS.map(() => 0));
    expect(PLAYERS.map((id) => status(id).mmr)).toEqual(PLAYERS.map(() => 1500));
  });

  it("goes_to_staff_after_thirty_minutes_even_if_only_one_approval_is_missing", async () => {
    declareInOrder(PLAYERS);
    prove();
    approveBy(["a", "b", "c"]);
    now += 30 * MINUTE - 1;
    await tick();
    expect((await shown()).state).toBe("SUBMITTING");
    now += 1;
    expect(approve("d")).toEqual({ outcome: "closed" });
    await tick();
    expect((await shown()).state).toBe("DISPUTED");
    expect(discord.staffNotices).toEqual([expect.stringContaining("30分")]);
    expect(status("a").lastRacedAt).toBeNull();
  });

  it("rates_everyone_once_when_the_quorum_approves", async () => {
    const [quitter = "", ...rest] = others;
    const order = [...rest, host];
    declareInOrder(order);
    markDnf(host, quitter);
    prove();
    now += MINUTE;
    approveBy(order.slice(0, QUORUM - 1));
    expect(order.map((id) => status(id).mmr)).toEqual(order.map(() => 1500));
    expect(approve(order[QUORUM - 1] ?? "")).toEqual({ outcome: "completed" });

    const [winner = "", second = ""] = order;
    const settled = PLAYERS.map(status);
    const mmrs = [...order, quitter].map((id) => status(id).mmr);
    expect(mmrs).toEqual(mmrs.toSorted((a, b) => b - a));
    expect(new Set(mmrs).size).toBe(PLAYERS.length);
    expect(status(winner)).toMatchObject({ wins: 1, lastRacedAt: now, peakMmr: mmrs[0] });
    expect(status(second).wins).toBe(0);
    expect(status(quitter)).toMatchObject({ wins: 0, peakMmr: 1500, lastRacedAt: now });
    expect(penaltyLevels()).toEqual(PLAYERS.map((id) => (id === quitter ? 1 : 0)));
    expect(await shown()).toMatchObject({ state: "COMPLETED", expiresAt: now + 20 * MINUTE });
    expect((await entry(winner))?.mmr).toEqual({ before: 1500, after: mmrs[0] });

    // Neither late clicks nor later polling ticks settle the Session again.
    expect(approve(order[QUORUM] ?? "")).toEqual({ outcome: "closed" });
    expect(declare(second, 1)).toBe("closed");
    expect(markDnf(host, winner)).toEqual({ outcome: "closed" });
    now += 60 * MINUTE;
    await tick();
    expect(PLAYERS.map(status)).toEqual(settled);
    expect(penaltyLevels()).toEqual(PLAYERS.map((id) => (id === quitter ? 1 : 0)));
  });

  it("treats_all_dnf_players_as_tied_for_last", async () => {
    const [one = "", two = "", ...rest] = others;
    markDnf(host, one);
    markDnf(host, two);
    declareInOrder([...rest, host]);
    prove();
    approveBy([...rest, host]);
    expect((await shown()).state).toBe("COMPLETED");
    expect(status(one).mmr).toBe(status(two).mmr);
    expect(status(one).mmr).toBeLessThan(status(host).mmr);
    expect(penaltyLevels().filter((level) => level === 1)).toHaveLength(2);
  });

  it("carries_ratings_and_the_peak_over_to_the_next_session", async () => {
    declareInOrder(PLAYERS);
    prove();
    approveBy(PLAYERS.slice(0, QUORUM));
    const peak = status("a").mmr;
    await reachSubmitting(2);
    declareInOrder(PLAYERS.toReversed(), 2);
    prove("a", IMAGE, 2);
    approveBy(PLAYERS.slice(0, QUORUM), 2);

    expect((await shown(2)).state).toBe("COMPLETED");
    expect(status("a").mmr).toBeLessThan(peak);
    expect(status("a")).toMatchObject({ peakMmr: peak, wins: 1 });
    expect(status("f").wins).toBe(1);
  });

  it("deletes_the_thread_twenty_minutes_after_completion", async () => {
    declareInOrder(PLAYERS);
    prove();
    approveBy(PLAYERS.slice(0, QUORUM));
    await tick();
    now += 20 * MINUTE - 1;
    await tick();
    expect(discord.deletedThreads).toEqual([]);
    now += 1;
    await tick();
    expect(discord.deletedThreads).toEqual(["thread-1"]);
  });

  it("notifies_the_players_only_when_there_is_a_table_to_approve_or_a_result", async () => {
    const { posts } = await shown();
    declareInOrder(PLAYERS);
    expect((await shown()).posts).toBe(posts);
    prove();
    expect((await shown()).posts).toBe(posts + 1);
    prove("b");
    approve("a");
    declare("f", 5);
    expect((await shown()).posts).toBe(posts + 1);
    declare("f", 6);
    expect((await shown()).posts).toBe(posts + 2);
    approveBy(PLAYERS.slice(0, QUORUM));
    expect((await shown()).posts).toBe(posts + 3);
  });
});
