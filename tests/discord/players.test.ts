import type { APIEmbed, ChatInputCommandInteraction, EmbedBuilder } from "discord.js";
import { MessageFlags } from "discord.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getPlayerStatus, registerPlayer, updatePlayerIgn } from "../../src/app/index.js";
import { type DatabaseHandle, schema } from "../../src/db/index.js";
import {
  createProfileIgnHandler,
  createRegisterHandler,
  createStatusHandler,
} from "../../src/discord/index.js";
import { openInitializedDatabase } from "../support/app.js";

const ALICE = { id: "200000000000000001", displayName: "alice-global" };
const BOB = { id: "200000000000000002", displayName: "bob-global" };

type User = typeof ALICE;
interface Reply {
  content?: string;
  flags?: unknown;
  embeds?: EmbedBuilder[];
}

/** The subset of a discord.js slash command interaction that the Player commands read. */
function fakeCommand(
  user: User,
  options: { ign?: string; user?: User; member?: object | null } = {},
) {
  const replies: Reply[] = [];
  const interaction = {
    user,
    member: { displayName: `${user.displayName} (server)` },
    options: {
      getString: () => options.ign ?? null,
      getUser: () => options.user ?? null,
      getMember: () => options.member ?? null,
    },
    reply: async (reply: Reply) => {
      replies.push(reply);
    },
  };
  return { interaction: interaction as unknown as ChatInputCommandInteraction, replies };
}

describe("player_commands", () => {
  let handle: DatabaseHandle;

  beforeEach(() => {
    handle = openInitializedDatabase();
  });
  afterEach(() => {
    handle.sqlite.close();
  });

  const register = async (user: User, ign: string): Promise<Reply | undefined> => {
    const { interaction, replies } = fakeCommand(user, { ign });
    await createRegisterHandler((id, input) => registerPlayer(handle, id, input))(interaction);
    return replies[0];
  };
  const changeIgn = async (user: User, ign: string): Promise<Reply | undefined> => {
    const { interaction, replies } = fakeCommand(user, { ign });
    await createProfileIgnHandler((id, input) => updatePlayerIgn(handle, id, input))(interaction);
    return replies[0];
  };
  const showStatus = async (
    user: User,
    options: { user?: User; member?: object | null } = {},
  ): Promise<{ replies: Reply[]; reply: Reply | undefined; embed: APIEmbed | undefined }> => {
    const { interaction, replies } = fakeCommand(user, options);
    await createStatusHandler((id) => getPlayerStatus(handle, id))(interaction);
    return { replies, reply: replies[0], embed: replies[0]?.embeds?.[0]?.toJSON() };
  };

  it("answers_registration_and_ign_changes_only_to_the_caller", async () => {
    const replies = [
      await changeIgn(ALICE, "Alice"),
      await register(ALICE, "@everyone"),
      await register(ALICE, "Alice"),
      await register(ALICE, "Other"),
      await changeIgn(ALICE, "Alice2"),
      await changeIgn(ALICE, "<@200000000000000002>"),
    ];

    expect(replies.map((reply) => reply?.flags)).toEqual(replies.map(() => MessageFlags.Ephemeral));
    expect(replies[0]?.content).toContain("/register");
    expect(replies[1]?.content).toContain("32文字");
    expect(replies[2]?.content).toMatch(/P0001.*1500/s);
    expect(replies[3]?.content).toMatch(/登録済み.*P0001/s);
    expect(replies[4]?.content).toContain("Alice2");
    expect(replies[5]?.content).toContain("32文字");
  });

  it("shows_exactly_the_seven_public_fields_and_no_disciplinary_state", async () => {
    await register(ALICE, "Alice");
    handle.db
      .update(schema.playerSeasonRatings)
      .set({ mmr: 1620, peakMmr: 1700, wins: 4, lastRacedAt: 1_767_225_600_000 })
      .run();
    const clean = await showStatus(ALICE);

    expect(clean.reply?.flags).toBeUndefined();
    expect(clean.reply?.content).toBeUndefined();
    expect(clean.embed?.fields?.map(({ name, value }) => [name, value])).toEqual([
      ["Discord表示名", "alice-global (server)"],
      ["IGN", "Alice"],
      ["Player ID", "P0001"],
      ["現在MMR", "1620"],
      ["最高MMR", "1700"],
      ["前回レース日時", "<t:1767225600:f>"],
      ["勝利数", "4"],
    ]);

    handle.db
      .update(schema.players)
      .set({
        penaltyLevel: 5,
        restrictedUntil: 4_000_000_000_000,
        queueCooldownUntil: 4_000_000_000_000,
        lastPenaltyEventAt: 1,
      })
      .run();
    const penalized = await showStatus(ALICE);
    expect(clean.replies).toHaveLength(1);
    expect(clean.reply?.embeds).toHaveLength(1);
    expect(JSON.stringify(penalized.replies)).toBe(JSON.stringify(clean.replies));
  });

  it("shows_another_player_even_after_they_left_the_server", async () => {
    await register(BOB, "_Bob_");

    const { embed } = await showStatus(ALICE, { user: BOB, member: null });
    const values = embed?.fields?.map((field) => field.value);

    expect(values?.slice(0, 3)).toEqual(["bob-global", "\\_Bob\\_", "P0001"]);
    expect(values?.[5]).toBe("なし");
    const uncached = await showStatus(ALICE, { user: BOB, member: { nick: "Bobby" } });
    expect(uncached.embed?.fields?.[0]?.value).toBe("Bobby");
  });

  it("tells_only_the_caller_when_the_target_is_not_registered", async () => {
    const self = await showStatus(ALICE);
    const other = await showStatus(ALICE, { user: BOB });

    expect(self.reply).toMatchObject({ flags: MessageFlags.Ephemeral });
    expect(self.reply?.content).toContain("/register");
    expect(other.reply).toMatchObject({ flags: MessageFlags.Ephemeral });
    expect(other.reply?.embeds).toBeUndefined();
  });
});
