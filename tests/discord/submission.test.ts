import {
  type AnySelectMenuInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  MessageFlags,
} from "discord.js";
import { describe, expect, it } from "vitest";
import type {
  ApproveResultsResult,
  ProposeDnfResult,
  SubmitProofResult,
} from "../../src/app/index.js";
import {
  createApproveHandler,
  createDnfHandler,
  createRankHandler,
  createSessionProofHandler,
} from "../../src/discord/index.js";

type Reply = { content?: string; flags?: unknown; embeds?: unknown[] };

function fakeInteraction(extra: Record<string, unknown> = {}) {
  const replies: Reply[] = [];
  const reply = async (message: Reply) => void replies.push(message);
  return { replies, interaction: { user: { id: "42" }, reply, ...extra } };
}

const CUSTOM_ID = { domain: "session", action: "any", id: "7" };

describe("submission_controls", () => {
  it("passes_on_the_selected_rank_and_player", async () => {
    const calls: unknown[] = [];
    const rank = fakeInteraction({ values: ["3"] });
    await createRankHandler((...args) => {
      calls.push(args);
      return { outcome: "declared" };
    })(rank.interaction as unknown as AnySelectMenuInteraction, CUSTOM_ID);
    const dnf = fakeInteraction({ values: ["12"] });
    await createDnfHandler((...args) => {
      calls.push(args);
      return { outcome: "marked" };
    })(dnf.interaction as unknown as AnySelectMenuInteraction, CUSTOM_ID);

    expect(calls).toEqual([
      [7, "42", 3],
      [7, "42", 12],
    ]);
    expect(rank.replies).toEqual([
      { content: expect.stringContaining("3位"), flags: MessageFlags.Ephemeral },
    ]);
    expect(dnf.replies[0]?.content).toContain("DNFにしました");
  });

  it("explains_every_dnf_and_approval_result", async () => {
    const dnf = async (result: ProposeDnfResult) => {
      const { interaction, replies } = fakeInteraction({ values: ["12"] });
      await createDnfHandler(() => result)(
        interaction as unknown as AnySelectMenuInteraction,
        CUSTOM_ID,
      );
      return replies[0]?.content;
    };
    expect(await dnf({ outcome: "recorded", count: 3, needed: 7 })).toContain("3 / 7");
    expect(await dnf({ outcome: "withdrawn", count: 2, needed: 7 })).toContain("取り消しました");
    expect(await dnf({ outcome: "disputed" })).toContain("Staff");
    expect(await dnf({ outcome: "already_dnf" })).toContain("すでにDNF");
    expect(await dnf({ outcome: "not_participant" })).toContain("参加者ではありません");

    const approve = async (result: ApproveResultsResult) => {
      const { interaction, replies } = fakeInteraction();
      await createApproveHandler(() => result)(
        interaction as unknown as ButtonInteraction,
        CUSTOM_ID,
      );
      return replies[0]?.content;
    };
    expect(await approve({ outcome: "approved", count: 3, needed: 7 })).toContain("3 / 7");
    expect(await approve({ outcome: "completed" })).toContain("確定しました");
    expect(await approve({ outcome: "not_ready" })).toContain("Result Proof");
    expect(await approve({ outcome: "is_dnf" })).toContain("DNF");
    expect(await approve({ outcome: "closed" })).toContain("終了");
  });

  it("shows_an_accepted_proof_to_everyone_and_a_refusal_only_to_the_player", async () => {
    const run = async (result: SubmitProofResult) => {
      const image = {
        url: "https://cdn.discordapp.com/result.png",
        name: "result.png",
        contentType: "image/png",
        size: 1234,
      };
      const { interaction, replies } = fakeInteraction({
        channelId: "thread-7",
        options: { getAttachment: () => image },
      });
      const calls: unknown[] = [];
      await createSessionProofHandler((...args) => {
        calls.push(args);
        return result;
      })(interaction as unknown as ChatInputCommandInteraction);
      return { calls, reply: replies[0] };
    };
    const accepted = await run({ outcome: "submitted", sessionId: 7 });
    expect(accepted.calls).toEqual([
      [
        "thread-7",
        "42",
        {
          url: "https://cdn.discordapp.com/result.png",
          fileName: "result.png",
          contentType: "image/png",
          bytes: 1234,
        },
      ],
    ]);
    expect(accepted.reply?.flags).toBeUndefined();
    expect(JSON.stringify(accepted.reply?.embeds)).toContain("result.png");

    const refusals = {
      invalid_image: "PNG",
      image_too_large: "10MB",
      not_a_session_thread: "スレッド内",
      closed: "レース終了後",
      not_participant: "参加者ではありません",
    } as const;
    for (const [outcome, text] of Object.entries(refusals)) {
      const { reply } = await run({ outcome: outcome as keyof typeof refusals });
      expect(reply?.flags).toBe(MessageFlags.Ephemeral);
      expect(reply?.content).toContain(text);
    }
  });
});
