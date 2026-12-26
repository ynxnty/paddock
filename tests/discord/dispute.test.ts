import {
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  MessageFlags,
  type ModalBuilder,
  type ModalSubmitInteraction,
} from "discord.js";
import { describe, expect, it } from "vitest";
import type { ResolveDisputeResult } from "../../src/app/index.js";
import {
  createDisputeButtonHandler,
  createDisputeModalHandler,
  createSessionResolveHandler,
} from "../../src/discord/index.js";

const CUSTOM_ID = { domain: "session", action: "dispute", id: "7" };

function fakeInteraction(extra: Record<string, unknown> = {}) {
  const replies: { content: string; flags: unknown }[] = [];
  const modals: ModalBuilder[] = [];
  const interaction = {
    user: { id: "42" },
    reply: async (reply: (typeof replies)[number]) => void replies.push(reply),
    showModal: async (modal: ModalBuilder) => void modals.push(modal),
    ...extra,
  };
  return { replies, modals, interaction };
}

describe("dispute_controls", () => {
  it("asks_a_participant_for_a_reason", async () => {
    const allowed = fakeInteraction();
    await createDisputeButtonHandler(() => ({ outcome: "allowed" }))(
      allowed.interaction as unknown as ButtonInteraction,
      CUSTOM_ID,
    );
    expect(JSON.stringify(allowed.modals)).toContain('"session:dispute:7"');
    expect(allowed.replies).toEqual([]);

    const refused = fakeInteraction();
    await createDisputeButtonHandler(() => ({ outcome: "not_participant" }))(
      refused.interaction as unknown as ButtonInteraction,
      CUSTOM_ID,
    );
    expect(refused.modals).toEqual([]);
    expect(refused.replies[0]?.content).toContain("参加者ではありません");
  });

  it("files_a_dispute_only_with_a_reason", async () => {
    const calls: unknown[] = [];
    const submit = async (text: string) => {
      const { interaction, replies } = fakeInteraction({
        fields: { getTextInputValue: () => text },
      });
      await createDisputeModalHandler((...args) => {
        calls.push(args);
        return { outcome: "disputed" };
      })(interaction as unknown as ModalSubmitInteraction, CUSTOM_ID);
      return replies[0]?.content;
    };
    expect(await submit(" \n ")).toContain("理由を入力");
    expect(calls).toEqual([]);
    expect(await submit(" ロビーが落ちた ")).toContain("受け付けました");
    expect(calls).toEqual([[7, "42", "ロビーが落ちた"]]);
  });

  it("passes_on_the_resolution_and_explains_the_result_only_to_staff", async () => {
    const calls: unknown[] = [];
    const run = async (result: ResolveDisputeResult, action = "finalize") => {
      const strings: Record<string, string> = { action, ranks: "P0001 DNF P0002" };
      const { interaction, replies } = fakeInteraction({
        options: { getInteger: () => 7, getString: (name: string) => strings[name] ?? null },
      });
      await createSessionResolveHandler((resolution) => {
        calls.push(resolution);
        return result;
      })(interaction as unknown as ChatInputCommandInteraction);
      expect(replies).toHaveLength(1);
      expect(replies[0]?.flags).toBe(MessageFlags.Ephemeral);
      return replies[0]?.content;
    };
    expect(await run({ outcome: "resolved" })).toMatch(/#7.*確定しました/);
    expect(calls).toEqual([
      { sessionId: 7, action: "finalize", ranks: "P0001 DNF P0002", staffDiscordId: "42" },
    ]);
    expect(await run({ outcome: "resolved" }, "reopen")).toContain("差し戻しました");
    expect(await run({ outcome: "resolved" }, "void")).toContain("無効にしました");
    expect(await run({ outcome: "not_found" })).toContain("見つかりません");
    expect(await run({ outcome: "not_disputed", state: "RACING" })).toContain("RACING");
    expect(await run({ outcome: "no_proof" })).toContain("/session proof");
    expect(await run({ outcome: "ranks_required" })).toContain("P0003 P0001 DNF P0002");
    const problems = {
      unreadable: ["*x*"],
      strangerPlayerIds: [9],
      repeatedPlayerIds: [1],
      missingPlayerIds: [2, 3],
      hasFinishers: false,
    };
    const invalid = await run({ outcome: "invalid_ranks", problems });
    for (const text of ["\\*x\\*", "P0009", "P0001", "P0002、P0003", "完走者がいません"]) {
      expect(invalid).toContain(text);
    }
    const long = { ...problems, unreadable: ["*".repeat(9000)] };
    expect((await run({ outcome: "invalid_ranks", problems: long }))?.length).toBeLessThan(2000);
  });
});
