import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Outbox, PanelPublisher } from "../../src/app/index.js";
import { type DatabaseHandle, enqueueEffect } from "../../src/db/index.js";
import { FakeDiscord, openInitializedDatabase } from "../support/app.js";

const PANEL_SETTINGS = {
  channelIds: { queue: "queue-ch", rotation: "rotation-ch", ta_ranking: "ta-ch" },
  sessionPlayerCount: 12,
};

describe("discord_outbox", () => {
  let handle: DatabaseHandle;
  let discord: FakeDiscord;
  let now: number;
  let stuck: string[];

  const createOutbox = () =>
    new Outbox({
      dbHandle: handle,
      gateway: discord,
      panels: new PanelPublisher({ dbHandle: handle, gateway: discord, ...PANEL_SETTINGS }),
      onEffectStuck: (effect) => stuck.push(effect.type),
      clock: () => now,
    });

  beforeEach(() => {
    handle = openInitializedDatabase();
    discord = new FakeDiscord();
    now = 1_000_000;
    stuck = [];
  });
  afterEach(() => {
    handle.sqlite.close();
  });

  it("retries_failed_effects_with_backoff_until_success_after_restart", async () => {
    enqueueEffect(handle.db, { type: "delete_thread", threadId: "t1" }, now);
    discord.offline = true;
    await createOutbox().processDue();

    discord.offline = false;
    now += 14_000;
    await createOutbox().processDue();
    expect(discord.deletedThreads).toEqual([]);

    now += 1_000;
    await createOutbox().processDue();
    expect(discord.deletedThreads).toEqual(["t1"]);
  });

  it("executes_each_completed_effect_only_once", async () => {
    enqueueEffect(handle.db, { type: "delete_thread", threadId: "t1" }, now);
    enqueueEffect(
      handle.db,
      {
        type: "sync_record_holder_role",
        roleId: "r1",
        newHolderDiscordId: "new",
        previousHolderDiscordId: "old",
      },
      now,
    );
    enqueueEffect(handle.db, { type: "notify_user", discordUserId: "u1", content: "hi" }, now);
    enqueueEffect(handle.db, { type: "update_embed", panelKey: "queue" }, now);
    const outbox = createOutbox();

    await Promise.all([outbox.processDue(), outbox.processDue()]);
    now += 86_400_000;
    await createOutbox().processDue();

    expect(discord.deletedThreads).toEqual(["t1"]);
    expect(discord.roleSyncs).toEqual(["r1:old->new"]);
    expect(discord.notifications).toEqual(["u1:hi"]);
    expect(discord.messages.size).toBe(1);
  });

  it("continues_with_other_effects_when_one_fails", async () => {
    discord.failingChannels.add("queue-ch");
    enqueueEffect(handle.db, { type: "update_embed", panelKey: "queue" }, now);
    enqueueEffect(handle.db, { type: "delete_thread", threadId: "t2" }, now);

    await createOutbox().processDue();

    expect(discord.deletedThreads).toEqual(["t2"]);
  });

  it("reports_an_effect_once_when_it_keeps_failing", async () => {
    discord.offline = true;
    enqueueEffect(handle.db, { type: "delete_thread", threadId: "t1" }, now);
    const outbox = createOutbox();

    for (let attempt = 0; attempt < 4; attempt += 1) {
      await outbox.processDue();
      now += 3_600_000;
    }
    expect(stuck).toEqual([]);

    for (let attempt = 0; attempt < 6; attempt += 1) {
      await outbox.processDue();
      now += 3_600_000;
    }
    expect(stuck).toEqual(["delete_thread"]);
  });
});
