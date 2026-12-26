import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Outbox, PanelPublisher, setupPanels } from "../../src/app/index.js";
import { type DatabaseHandle, schema } from "../../src/db/index.js";
import { FakeDiscord, openInitializedDatabase } from "../support/app.js";

describe("persistent_panels", () => {
  let handle: DatabaseHandle;
  let discord: FakeDiscord;
  let now: number;

  const setup = (queueChannelId = "queue-ch") => {
    const outbox = new Outbox({
      dbHandle: handle,
      gateway: discord,
      panels: new PanelPublisher({
        dbHandle: handle,
        gateway: discord,
        channelIds: { queue: queueChannelId, rotation: "rotation-ch", ta_ranking: "ta-ch" },
        sessionPlayerCount: 12,
        taRankingLimit: 10,
      }),
      onEffectFailure: () => {},
      clock: () => now,
    });
    return { outbox, run: () => setupPanels({ dbHandle: handle, outbox }, now) };
  };
  const channels = () => [...discord.messages.values()].map((message) => message.channelId).sort();

  beforeEach(() => {
    handle = openInitializedDatabase();
    discord = new FakeDiscord();
    now = 1_000_000;
  });
  afterEach(() => {
    handle.sqlite.close();
  });

  it("posts_one_panel_per_channel_and_edits_them_on_rerun", async () => {
    expect(await setup().run()).toEqual({ queue: true, rotation: true, ta_ranking: true });
    const firstIds = [...discord.messages.keys()];

    await setup().run();

    expect(channels()).toEqual(["queue-ch", "rotation-ch", "ta-ch"]);
    expect([...discord.messages.keys()]).toEqual(firstIds);
  });

  it("recreates_a_deleted_panel_and_keeps_using_the_new_message", async () => {
    await setup().run();
    discord.messages.clear();

    await setup().run();
    const recreatedIds = [...discord.messages.keys()];
    await setup().run();

    expect(channels()).toEqual(["queue-ch", "rotation-ch", "ta-ch"]);
    expect([...discord.messages.keys()]).toEqual(recreatedIds);
  });

  it("does_not_post_duplicates_when_setup_runs_concurrently", async () => {
    const { run } = setup();
    await Promise.all([run(), run()]);
    expect(channels()).toEqual(["queue-ch", "rotation-ch", "ta-ch"]);
  });

  it("posts_a_new_panel_when_the_configured_channel_changes", async () => {
    await setup().run();
    await setup("new-queue-ch").run();
    expect(channels()).toContain("new-queue-ch");
  });

  it("reports_a_failed_panel_and_recovers_it_from_the_outbox", async () => {
    discord.failingChannels.add("rotation-ch");
    const { run, outbox } = setup();
    expect(await run()).toEqual({ queue: true, rotation: false, ta_ranking: true });

    discord.failingChannels.clear();
    now += 60_000;
    await outbox.processDue();
    expect(channels()).toEqual(["queue-ch", "rotation-ch", "ta-ch"]);
  });

  it("shows_queue_size_and_stored_rotation_courses", async () => {
    handle.db.insert(schema.players).values({ discordUserId: "u1", ign: "A", createdAt: 0 }).run();
    handle.db.insert(schema.queueEntries).values({ playerId: 1, enqueuedAt: 0 }).run();
    handle.db
      .insert(schema.mapRotations)
      .values({
        weekStartJst: "2026-12-21",
        slot: "current",
        courseIdsJson: '["spa","suzuka","fuji"]',
        createdAt: 0,
      })
      .run();

    await setup().run();

    const views = Object.fromEntries(
      [...discord.messages.values()].map(({ view }) => [view.key, view]),
    );
    const current = [
      { id: "spa", name: "Course spa", laps: 10 },
      { id: "suzuka", name: "Course suzuka", laps: 10 },
      { id: "fuji", name: "Course fuji", laps: 10 },
    ];
    expect(views).toEqual({
      queue: { key: "queue", waitingCount: 1, sessionPlayerCount: 12 },
      rotation: { key: "rotation", current, next: null },
      ta_ranking: {
        key: "ta_ranking",
        courses: current.map((course) => ({ ...course, ranking: [] })),
      },
    });
  });
});
