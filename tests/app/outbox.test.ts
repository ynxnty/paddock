import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Outbox, PanelPublisher } from "../../src/app/index.js";
import { type DatabaseHandle, enqueueEffect, schema } from "../../src/db/index.js";
import { FakeDiscord, openInitializedDatabase } from "../support/app.js";

const PANEL_SETTINGS = {
  channelIds: { queue: "queue-ch", rotation: "rotation-ch", ta_ranking: "ta-ch" },
  sessionPlayerCount: 12,
  taRankingLimit: 10,
};

describe("discord_outbox", () => {
  let handle: DatabaseHandle;
  let discord: FakeDiscord;
  let now: number;
  let failures: { effectId: number; attempts: number; needsAttention: boolean }[];

  const createOutbox = () =>
    new Outbox({
      dbHandle: handle,
      gateway: discord,
      panels: new PanelPublisher({ dbHandle: handle, gateway: discord, ...PANEL_SETTINGS }),
      onEffectFailure: ({ effectId, attempts, needsAttention }) =>
        failures.push({ effectId, attempts, needsAttention }),
      clock: () => now,
    });

  beforeEach(() => {
    handle = openInitializedDatabase();
    discord = new FakeDiscord();
    now = 1_000_000;
    failures = [];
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
    enqueueEffect(handle.db, { type: "sync_record_holder_role", courseId: "spa" }, now);
    enqueueEffect(handle.db, { type: "notify_user", discordUserId: "u1", content: "hi" }, now);
    enqueueEffect(handle.db, { type: "update_embed", panelKey: "queue" }, now);
    const outbox = createOutbox();

    await Promise.all([outbox.processDue(), outbox.processDue()]);
    now += 86_400_000;
    await createOutbox().processDue();

    expect(discord.deletedThreads).toEqual(["t1"]);
    expect(discord.roleSyncs).toEqual(["100000000000000101:null"]);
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

  it("reports_every_failure_and_flags_every_fifth_for_staff", async () => {
    discord.offline = true;
    enqueueEffect(handle.db, { type: "delete_thread", threadId: "t1" }, now);
    const outbox = createOutbox();

    for (let attempt = 0; attempt < 10; attempt += 1) {
      await outbox.processDue();
      now += 3_600_000;
    }

    expect(failures.map((failure) => failure.attempts)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(
      failures.filter((failure) => failure.needsAttention).map((failure) => failure.attempts),
    ).toEqual([5, 10]);
  });

  it("retries_effects_still_in_backoff_when_recovering_at_startup", async () => {
    enqueueEffect(handle.db, { type: "delete_thread", threadId: "t1" }, now);
    discord.offline = true;
    await createOutbox().processDue();
    discord.offline = false;

    const restarted = createOutbox();
    restarted.recover();
    await restarted.processDue();

    expect(discord.deletedThreads).toEqual(["t1"]);
  });

  it("syncs_the_current_record_holder_even_when_retries_run_out_of_order", async () => {
    const submit = (playerId: number, timeMs: number, submittedAt: number, status = "APPROVED") =>
      handle.db
        .insert(schema.taSubmissions)
        .values({ playerId, courseId: "spa", timeMs, videoUrl: "v", status, submittedAt })
        .run();
    for (const discordUserId of ["alice", "bob", "carol"]) {
      handle.db.insert(schema.players).values({ discordUserId, ign: "x", createdAt: 0 }).run();
    }
    const sync = { type: "sync_record_holder_role", courseId: "spa" } as const;
    const outbox = createOutbox();

    submit(1, 100_000, 1);
    const first = enqueueEffect(handle.db, sync, now);
    discord.offline = true;
    await outbox.run(first);
    discord.offline = false;

    submit(3, 90_000, 3);
    submit(2, 90_000, 2);
    submit(1, 80_000, 4, "PENDING");
    await outbox.run(enqueueEffect(handle.db, sync, now));
    await outbox.run(first);

    expect(discord.roleSyncs).toEqual(["100000000000000101:bob", "100000000000000101:bob"]);
  });

  it("leaves_the_remaining_effects_for_the_next_start_when_stopped", async () => {
    enqueueEffect(handle.db, { type: "notify_user", discordUserId: "u1", content: "a" }, now);
    enqueueEffect(handle.db, { type: "notify_user", discordUserId: "u2", content: "b" }, now);
    const stop = new AbortController();

    const processing = createOutbox().processDue(stop.signal);
    stop.abort();
    await processing;
    expect(discord.notifications).toEqual(["u1:a"]);

    await createOutbox().processDue();
    expect(discord.notifications).toEqual(["u1:a", "u2:b"]);
  });
});
