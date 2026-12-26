import { type ButtonInteraction, MessageFlags } from "discord.js";
import { describe, expect, it } from "vitest";
import type { ConfirmReadyResult, JoinQueueResult } from "../../src/app/index.js";
import {
  createQueueJoinHandler,
  createQueueLeaveHandler,
  createSessionReadyHandler,
  decodeCustomId,
} from "../../src/discord/index.js";

function click(customId: string) {
  const replies: { content: string; flags: unknown }[] = [];
  const interaction = {
    user: { id: "42" },
    reply: async (reply: (typeof replies)[number]) => void replies.push(reply),
  } as unknown as ButtonInteraction;
  const parsed = decodeCustomId(customId);
  if (parsed === null) {
    throw new Error(`Malformed customId: ${customId}`);
  }
  return { interaction, parsed, replies };
}

describe("match_queue_buttons", () => {
  it("explains_every_join_result_only_to_the_caller", async () => {
    const cases: [JoinQueueResult, RegExp][] = [
      [{ outcome: "joined", waitingCount: 4 }, /参加しました.*4人/],
      [{ outcome: "matched", sessionId: 7 }, /#7.*参加確定/],
      [{ outcome: "already_queued" }, /すでに/],
      [{ outcome: "not_registered" }, /\/register/],
      [
        { outcome: "restricted", level: 2, restrictedUntil: 1_800_000_000_000 },
        /制限.*<t:1800000000:f>/s,
      ],
      [{ outcome: "restricted", level: 5, restrictedUntil: null }, /制限.*無期限/s],
      [{ outcome: "cooldown", until: 1_800_000_000_000 }, /<t:1800000000:T>/],
      [{ outcome: "in_session", sessionId: 7 }, /#7.*参加中/],
    ];
    for (const [result, expected] of cases) {
      const { interaction, parsed, replies } = click("queue:join");
      await createQueueJoinHandler(() => result)(interaction, parsed);
      expect(replies).toEqual([
        { content: expect.stringMatching(expected), flags: MessageFlags.Ephemeral },
      ]);
    }
  });

  it("answers_a_leave_request", async () => {
    const { interaction, parsed, replies } = click("queue:leave");
    await createQueueLeaveHandler(() => ({ outcome: "left" }))(interaction, parsed);
    await createQueueLeaveHandler(() => ({ outcome: "not_queued" }))(interaction, parsed);
    expect(replies.map((reply) => reply.content)).toEqual([
      expect.stringContaining("退出しました"),
      expect.stringContaining("参加していません"),
    ]);
  });

  it("confirms_the_session_named_by_the_button", async () => {
    const calls: unknown[] = [];
    const results: ConfirmReadyResult[] = [
      { outcome: "confirmed", readyCount: 5, playerCount: 12 },
      { outcome: "closed" },
    ];
    const { interaction, parsed, replies } = click("session:ready:7");
    for (const result of results) {
      await createSessionReadyHandler((...args) => {
        calls.push(args);
        return result;
      })(interaction, parsed);
    }
    expect(calls).toEqual([
      [7, "42"],
      [7, "42"],
    ]);
    expect(replies.map((reply) => reply.content)).toEqual([
      expect.stringContaining("5 / 12"),
      expect.stringContaining("終了"),
    ]);
  });
});
