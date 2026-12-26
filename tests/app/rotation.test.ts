import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  advanceMapRotation,
  initializeDatabase,
  Outbox,
  PanelPublisher,
  type PanelView,
  runRotationAction,
} from "../../src/app/index.js";
import type { DatabaseHandle } from "../../src/db/index.js";
import { FakeDiscord, openInitializedDatabase, TEST_COURSES } from "../support/app.js";

const SATURDAY = Date.parse("2026-12-26T12:00:00+09:00");
const LAST_MOMENT = Date.parse("2026-12-27T23:59:59.999+09:00");
const MONDAY = Date.parse("2026-12-28T00:00:00+09:00");
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

describe("map_rotation", () => {
  let handle: DatabaseHandle;
  let discord: FakeDiscord;
  let outbox: Outbox;
  let now: number;

  /** What the polling worker does on every tick, at startup included. */
  const tick = async (at: number) => {
    now = at;
    advanceMapRotation(handle, now);
    await outbox.processDue();
  };
  const run = (action: "view" | "reroll", at: number) => {
    now = at;
    return runRotationAction({ dbHandle: handle, outbox }, action, now);
  };
  const panel = <K extends PanelView["key"]>(key: K) =>
    [...discord.messages.values()]
      .map(({ view }) => view)
      .find((view): view is Extract<PanelView, { key: K }> => view.key === key);
  const shown = () => {
    const view = panel("rotation");
    return {
      current: view?.current?.map((course) => course.name) ?? [],
      next: view?.next?.map((course) => course.name) ?? [],
    };
  };
  const shared = (left: string[], right: string[]) => left.filter((name) => right.includes(name));

  beforeEach(() => {
    handle = openInitializedDatabase();
    discord = new FakeDiscord();
    outbox = new Outbox({
      dbHandle: handle,
      gateway: discord,
      panels: new PanelPublisher({
        dbHandle: handle,
        gateway: discord,
        channelIds: { queue: "queue-ch", rotation: "rotation-ch", ta_ranking: "ta-ch" },
        sessionPlayerCount: 12,
        taRankingLimit: 10,
      }),
      onEffectFailure: () => {},
      clock: () => now,
    });
  });
  afterEach(() => {
    handle.sqlite.close();
  });

  it("creates_both_weeks_on_first_start_and_publishes_them_with_laps", async () => {
    await tick(SATURDAY);

    const { current, next } = shown();
    expect(new Set([...current, ...next]).size).toBe(6);
    expect(panel("rotation")?.current?.map((course) => course.laps)).toEqual([10, 10, 10]);
  });

  it("promotes_next_week_once_at_monday_midnight_in_japan", async () => {
    await tick(SATURDAY);
    const before = shown();
    await tick(LAST_MOMENT);
    expect(shown()).toEqual(before);

    await tick(MONDAY);
    const after = shown();
    expect(after.current).toEqual(before.next);
    expect(after.next).toHaveLength(3);
    expect(shared(after.next, after.current)).toEqual([]);

    await tick(MONDAY + 15_000);
    await tick(MONDAY + WEEK_MS - 1);
    expect(shown()).toEqual(after);
  });

  it("catches_up_after_being_offline_for_several_weeks", async () => {
    await tick(SATURDAY);
    await tick(MONDAY + 3 * WEEK_MS);
    const caughtUp = shown();
    expect(new Set([...caughtUp.current, ...caughtUp.next]).size).toBe(6);

    await tick(MONDAY + 4 * WEEK_MS - 1);
    expect(shown()).toEqual(caughtUp);
    await tick(MONDAY + 4 * WEEK_MS);
    expect(shown().current).toEqual(caughtUp.next);
  });

  it("draws_only_active_courses", async () => {
    const courses = [...TEST_COURSES, { ...TEST_COURSES[0], id: "retired", name: "Retired" }].map(
      (course) => ({ ...course, active: course.id !== "retired" }) as (typeof TEST_COURSES)[number],
    );
    initializeDatabase(handle, { courses }, 0);
    for (let week = 0; week < 30; week++) {
      await tick(MONDAY + week * WEEK_MS);
      expect([...shown().current, ...shown().next]).not.toContain("Retired");
    }
  });

  it("moves_the_ta_ranking_to_the_promoted_courses", async () => {
    await tick(SATURDAY);
    await tick(MONDAY);
    expect(panel("ta_ranking")?.courses?.map((course) => course.name)).toEqual(shown().current);
  });

  it("publishes_a_rollover_after_discord_recovers", async () => {
    await tick(SATURDAY);
    const { next } = shown();
    discord.offline = true;
    await tick(MONDAY);
    discord.offline = false;
    await tick(MONDAY + 60_000);
    expect(shown().current).toEqual(next);
  });

  it("view_refreshes_the_panel_without_changing_the_courses", async () => {
    await tick(SATURDAY);
    const before = shown();
    discord.messages.clear();

    const report = await run("view", SATURDAY);

    expect(shown()).toEqual(before);
    expect(report.panelUpdated).toBe(true);
    expect(report.current.map((course) => course.name)).toEqual(before.current);
    expect(report.next.map((course) => course.name)).toEqual(before.next);
  });

  it("reroll_replaces_both_weeks_without_repeating_any_consecutive_week", async () => {
    const extra = ["le-mans", "daytona", "bathurst", "sardegna", "nurburgring", "goodwood"];
    const courses = [
      ...TEST_COURSES,
      ...extra.map((id) => ({
        id,
        name: `Course ${id}`,
        laps: 5,
        active: true,
        record_holder_role_id: "100000000000000101",
      })),
    ];
    initializeDatabase(handle, { courses }, 0);
    await tick(SATURDAY);
    const lastWeek = shown().current;
    await tick(MONDAY);
    const before = shown();

    await run("reroll", MONDAY + 1_000);

    const after = shown();
    expect(shared(after.current, before.current)).toEqual([]);
    expect(shared(after.current, lastWeek)).toEqual([]);
    expect(shared(after.next, after.current)).toEqual([]);
    expect(shared(after.next, before.next)).toEqual([]);

    await tick(MONDAY + WEEK_MS);
    expect(shown().current).toEqual(after.next);
  });

  it("reroll_changes_the_current_week_even_with_only_six_active_courses", async () => {
    await tick(SATURDAY);
    await tick(MONDAY);
    const before = shown();

    await run("reroll", MONDAY + 1_000);

    const after = shown();
    expect(shared(after.current, before.current)).toEqual([]);
    expect(shared(after.next, after.current)).toEqual([]);
  });

  it("reroll_keeps_the_new_courses_when_the_panel_update_fails", async () => {
    await tick(SATURDAY);
    discord.failingChannels.add("rotation-ch");
    const report = await run("reroll", SATURDAY);
    expect(report.panelUpdated).toBe(false);

    discord.failingChannels.clear();
    await tick(SATURDAY + 60_000);
    expect(shown().current).toEqual(report.current.map((course) => course.name));
  });
});
