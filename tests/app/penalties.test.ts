import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  decayPenalties,
  Outbox,
  PanelPublisher,
  recordViolation,
  registerPlayer,
  setPenaltyLevel,
} from "../../src/app/index.js";
import {
  type DatabaseHandle,
  findPlayerPenalty,
  runImmediateTransaction,
  schema,
} from "../../src/db/index.js";
import type { PenaltyLevel } from "../../src/domain/index.js";
import { FakeDiscord, openInitializedDatabase } from "../support/app.js";

const ALICE = "200000000000000001";
const BOB = "200000000000000002";
const STAFF = "200000000000000009";
const NOW = Date.UTC(2027, 0, 1);
const DAY = 86_400_000;

describe("player_penalties", () => {
  let handle: DatabaseHandle;
  let discord: FakeDiscord;

  beforeEach(() => {
    handle = openInitializedDatabase();
    discord = new FakeDiscord();
    registerPlayer(handle, ALICE, "Alice", NOW);
    registerPlayer(handle, BOB, "Bob", NOW);
  });
  afterEach(() => {
    handle.sqlite.close();
  });

  const violate = (playerId: number, now: number) =>
    runImmediateTransaction(handle.sqlite, () => recordViolation(handle.db, playerId, "dnf", now));
  const override = (
    targetId: string,
    level: PenaltyLevel,
    now = NOW,
    reason: string | null = null,
  ) => setPenaltyLevel(handle, { targetId, level, reason, staffDiscordId: STAFF }, now);
  const penalty = (playerId: number) => findPlayerPenalty(handle.db, playerId)?.state;
  const history = () =>
    handle.db
      .select()
      .from(schema.penaltyEvents)
      .all()
      .map((event) => [event.playerId, event.source, event.delta, event.levelAfter, event.reason]);
  const deliver = () =>
    new Outbox({
      dbHandle: handle,
      gateway: discord,
      panels: new PanelPublisher({
        dbHandle: handle,
        gateway: discord,
        channelIds: { queue: "q", rotation: "r", ta_ranking: "t" },
        sessionPlayerCount: 12,
        taRankingLimit: 10,
      }),
      onEffectFailure: () => {},
      clock: () => NOW + 1_000 * DAY,
    }).processDue();

  it("escalates_repeated_violations_and_notifies_the_player_each_time", async () => {
    for (let count = 0; count < 6; count += 1) {
      violate(1, NOW);
    }

    expect(penalty(1)).toEqual({ level: 5, restrictedUntil: null, lastEventAt: NOW });
    expect(penalty(2)).toMatchObject({ level: 0 });
    expect(history()).toEqual([
      [1, "dnf", 1, 1, null],
      [1, "dnf", 1, 2, null],
      [1, "dnf", 1, 3, null],
      [1, "dnf", 1, 4, null],
      [1, "dnf", 1, 5, null],
      [1, "dnf", 0, 5, null],
    ]);
    await deliver();
    expect(discord.notifications).toHaveLength(6);
    expect(discord.notifications[0]).toMatch(new RegExp(`^${ALICE}:.*警告.*DNF`, "s"));
    // 24 hours, then 3 more days on top of them.
    expect(discord.notifications[2]).toContain(`<t:${(NOW + 4 * DAY) / 1000}:f>`);
    expect(discord.notifications[4]).toContain("無期限");
  });

  it("leaves_no_penalty_or_notice_when_the_surrounding_transaction_fails", async () => {
    expect(() =>
      runImmediateTransaction(handle.sqlite, () => {
        recordViolation(handle.db, 1, "room_timeout", NOW);
        throw new Error("completion failed");
      }),
    ).toThrow("completion failed");

    expect(penalty(1)).toMatchObject({ level: 0 });
    await deliver();
    expect(discord.notifications).toEqual([]);
  });

  it("decays_every_due_player_once_and_never_a_banned_one", () => {
    override("P0001", 3);
    override("P0002", 5);

    decayPenalties(handle, NOW + 30 * DAY - 1);
    expect(penalty(1)?.level).toBe(3);

    decayPenalties(handle, NOW + 30 * DAY);
    decayPenalties(handle, NOW + 30 * DAY);
    expect(penalty(1)).toMatchObject({ level: 2, lastEventAt: NOW + 30 * DAY });

    decayPenalties(handle, NOW + 3_650 * DAY);
    expect(penalty(1)?.level).toBe(0);
    expect(penalty(2)?.level).toBe(5);
    expect(history().slice(2)).toEqual([
      [1, "decay", -1, 2, null],
      [1, "decay", -2, 0, null],
    ]);
  });

  it("settles_overdue_decay_before_counting_a_new_violation", () => {
    override("P0001", 3);

    violate(1, NOW + 61 * DAY);

    expect(penalty(1)).toEqual({
      level: 2,
      restrictedUntil: NOW + 62 * DAY,
      lastEventAt: NOW + 61 * DAY,
    });
  });

  it("lets_staff_set_any_level_and_records_who_did_it", async () => {
    override("P0001", 5, NOW, "暴言");
    const lifted = override("p0001", 0, NOW + DAY);

    expect(lifted).toEqual({
      outcome: "updated",
      playerId: "P0001",
      level: 0,
      restrictedUntil: null,
    });
    expect(penalty(1)).toEqual({ level: 0, restrictedUntil: null, lastEventAt: NOW + DAY });
    expect(history()).toEqual([
      [1, "admin", 5, 5, "暴言"],
      [1, "admin", -5, 0, null],
    ]);
    await deliver();
    expect(discord.adminLogs[0]).toMatch(
      new RegExp(`${STAFF}.*P0001.*${ALICE}.*0 から 5.*暴言`, "s"),
    );
    expect(discord.adminLogs[1]).toContain("5 から 0");
    expect(discord.notifications).toHaveLength(2);
    expect(discord.notifications[0]).toContain("暴言");
  });

  it("words_a_reduction_to_level_one_as_a_change_and_not_as_a_warning", async () => {
    override("P0001", 3);
    override("P0001", 1);

    await deliver();
    expect(discord.notifications[1]).toContain("1 になりました");
    expect(discord.notifications[1]).not.toContain("警告");
  });

  it("changes_nothing_when_the_target_does_not_exist", async () => {
    expect(override("P0099", 3)).toEqual({ outcome: "player_not_found" });
    expect(override("Alice", 3)).toEqual({ outcome: "player_not_found" });

    expect(history()).toEqual([]);
    await deliver();
    expect(discord.adminLogs).toEqual([]);
  });
});
