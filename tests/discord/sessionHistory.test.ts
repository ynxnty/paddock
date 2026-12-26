import {
  type ActionRowBuilder,
  type APIButtonComponentWithCustomId,
  type ButtonBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type EmbedBuilder,
  MessageFlags,
} from "discord.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findSessionHistory, registerPlayer, turnHistoryPage } from "../../src/app/index.js";
import type { DatabaseHandle } from "../../src/db/index.js";
import {
  createHistoryPageHandler,
  createSessionHistoryHandler,
  InteractionRouter,
} from "../../src/discord/index.js";
import { openInitializedDatabase } from "../support/app.js";
import { playSession } from "../support/sessions.js";

const COMPLETED_AT = 1_767_225_600_000;

interface Message {
  content?: string;
  flags?: unknown;
  embeds?: EmbedBuilder[];
  components?: ActionRowBuilder<ButtonBuilder>[];
}

function buttons(message: Message | undefined) {
  return (message?.components ?? []).flatMap((row) =>
    row.toJSON().components.map((button) => {
      const { custom_id, disabled } = button as APIButtonComponentWithCustomId;
      return { customId: custom_id, disabled: disabled ?? false };
    }),
  );
}

const embedOf = (message: Message | undefined) => message?.embeds?.[0]?.toJSON();

describe("session_history_command", () => {
  let handle: DatabaseHandle;

  beforeEach(() => {
    handle = openInitializedDatabase();
    for (const id of ["1", "2", "3"]) {
      registerPlayer(handle, id, `_P${id}_`);
    }
  });
  afterEach(() => {
    handle.sqlite.close();
  });

  const showHistory = async (userId: string, target?: string) => {
    const replies: Message[] = [];
    await createSessionHistoryHandler((id) => findSessionHistory(handle, id))({
      user: { id: userId },
      options: { getUser: () => (target === undefined ? null : { id: target }) },
      reply: async (reply: Message) => void replies.push(reply),
    } as unknown as ChatInputCommandInteraction);
    expect(replies).toHaveLength(1);
    return replies[0];
  };
  /** Goes through a router of its own each time, like the first press after a restart. */
  const press = async (customId: string | undefined) => {
    const updates: Message[] = [];
    const router = new InteractionRouter({
      staffRoleId: "staff",
      onError: async (_context, error) => {
        throw error;
      },
    }).button(
      "history:page",
      "everyone",
      createHistoryPageHandler((playerId, index) => turnHistoryPage(handle, playerId, index)),
    );
    await router.handle({
      customId,
      user: { id: "someone-else" },
      isChatInputCommand: () => false,
      isButton: () => true,
      update: async (message: Message) => void updates.push(message),
    } as unknown as ButtonInteraction);
    expect(updates).toHaveLength(1);
    return updates[0];
  };

  it("shows_the_session_with_its_course_date_and_final_standings", async () => {
    playSession(handle, { finishers: ["2", "1"], dnfs: ["3"], courseId: "spa" }, COMPLETED_AT);
    // Fixed values, so that the test does not depend on the rating formula.
    for (const [playerId, mmrAfter] of [
      [1, 1500],
      [2, 1532],
      [3, 1468],
    ] as const) {
      handle.sqlite
        .prepare("UPDATE session_participants SET mmr_after = ? WHERE player_id = ?")
        .run(mmrAfter, playerId);
    }
    const reply = await showHistory("1");
    const embed = embedOf(reply);

    expect(reply?.flags).toBeUndefined();
    expect(embed?.title).toContain("Session #1");
    expect(embed?.author?.name).toContain("_P1_（P0001）");
    expect(embed?.fields?.map(({ name, value }) => [name, value])).toEqual([
      ["コース", "Course spa（10周）"],
      ["実施日時", "<t:1767225600:f>"],
    ]);
    expect(embed?.description?.split("\n")).toEqual([
      "**1位** P0002 \\_P2\\_ <@2> 1500 → 1532（+32）",
      "**2位** P0001 \\_P1\\_ <@1> 1500 → 1500（+0）",
      "**DNF** P0003 \\_P3\\_ <@3> 1500 → 1468（-32）",
    ]);
    expect(embed?.footer?.text).toContain("1 / 1");
  });

  it("turns_pages_from_the_custom_id_alone_and_stops_at_both_ends", async () => {
    for (const offset of [0, 1, 2]) {
      playSession(handle, { finishers: ["1", "2"], courseId: "spa" }, COMPLETED_AT + offset);
    }
    const first = await showHistory("3", "2");
    expect(embedOf(first)?.title).toContain("#3");
    expect(buttons(first).map((button) => button.disabled)).toEqual([true, false]);
    expect(buttons(first)[1]?.customId).toBe("history:page:2:1");

    const second = await press(buttons(first)[1]?.customId);
    expect(embedOf(second)?.title).toContain("#2");
    expect(buttons(second)).toEqual([
      { customId: "history:page:2:0", disabled: false },
      { customId: "history:page:2:2", disabled: false },
    ]);

    const last = await press(buttons(second)[1]?.customId);
    expect(embedOf(last)?.title).toContain("#1");
    expect(buttons(last).map((button) => button.disabled)).toEqual([false, true]);
    expect(embedOf(await press(buttons(second)[0]?.customId))).toEqual(embedOf(first));
  });

  it("fits_the_largest_session_with_the_longest_igns_into_one_embed", async () => {
    const ids = Array.from({ length: 16 }, (_, index) => String(10n ** 19n + BigInt(index)));
    for (const id of ids) {
      registerPlayer(handle, id, "_".repeat(32));
    }
    playSession(handle, { finishers: ids, courseId: "spa" }, COMPLETED_AT);

    const reply = await showHistory(ids[0] ?? "");
    // toJSON throws when a part of the embed is longer than Discord allows.
    expect(embedOf(reply)?.description?.split("\n")).toHaveLength(16);
  });

  it("tells_only_the_caller_when_there_is_nothing_to_show", async () => {
    const cases: [Message | undefined, string][] = [
      [await showHistory("1"), "完了済みのSessionはまだありません"],
      [await showHistory("1", "2"), "完了済みのSessionはまだありません"],
      [await showHistory("9"), "/register"],
      [await showHistory("1", "9"), "このユーザーはまだ登録されていません"],
    ];
    for (const [reply, expected] of cases) {
      expect(reply?.content).toContain(expected);
      expect(reply?.flags).toBe(MessageFlags.Ephemeral);
      expect(reply?.embeds).toBeUndefined();
    }
  });
});
