import {
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  MessageFlags,
  type ModalSubmitInteraction,
} from "discord.js";
import { describe, expect, it } from "vitest";
import type {
  RevokeTimeAttackResult,
  SubmitTimeAttackResult,
  TimeAttackEntry,
  TimeAttackReview,
  TimeAttackRevocation,
} from "../../src/app/index.js";
import {
  createAdminTaRevokeHandler,
  createCourseAutocompleteHandler,
  createTaApproveHandler,
  createTaRejectHandler,
  createTaRejectModalHandler,
  createTaSubmitHandler,
  renderTaReview,
} from "../../src/discord/index.js";
import type { TaSubmission } from "../../src/domain/index.js";

const PENDING: TaSubmission = {
  id: 7,
  courseId: "spa",
  courseName: "スパ",
  playerId: 1,
  discordUserId: "42",
  ign: "a_b_c",
  timeMs: 114_321,
  videoUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  status: "PENDING",
  submittedAt: 1_800_000_000_000,
  reviewedByDiscordId: null,
  reason: null,
};
const REJECTED: TaSubmission = {
  ...PENDING,
  status: "REJECTED",
  reviewedByDiscordId: "staff",
  reason: "動画が非公開です",
};

type Message = { content?: string; flags?: unknown; components?: unknown[]; embeds?: unknown[] };

function fakeInteraction(extra: Record<string, unknown> = {}) {
  const replies: Message[] = [];
  const updates: Message[] = [];
  const modals: { toJSON(): { custom_id: string } }[] = [];
  const interaction = {
    user: { id: "staff" },
    replied: false,
    deferred: false,
    reply: async (message: Message) => {
      interaction.replied = true;
      replies.push(message);
    },
    followUp: async (message: Message) => void replies.push(message),
    update: async (message: Message) => {
      interaction.replied = true;
      updates.push(message);
    },
    showModal: async (modal: (typeof modals)[number]) => void modals.push(modal),
    ...extra,
  };
  return { interaction, replies, updates, modals };
}

const customId = (action: string, id = "7") => ({ domain: "ta", action, id });
const text = (value: unknown) => JSON.stringify(value);

describe("ta_submit_command", () => {
  const run = async (result: SubmitTimeAttackResult) => {
    const strings: Record<string, string> = { course: "spa", time: "1:54.321", video_url: "url" };
    const { interaction, replies } = fakeInteraction({
      options: { getString: (name: string) => strings[name] },
    });
    const entries: TimeAttackEntry[] = [];
    await createTaSubmitHandler((entry) => {
      entries.push(entry);
      return result;
    })(interaction as unknown as ChatInputCommandInteraction);
    return { entries, reply: replies[0] };
  };

  it("passes_the_input_on_and_confirms_only_to_the_player", async () => {
    const { entries, reply } = await run({
      outcome: "submitted",
      submissionId: 7,
      courseName: "スパ",
      timeMs: 114_321,
    });
    expect(entries).toEqual([
      { discordUserId: "staff", courseId: "spa", time: "1:54.321", videoUrl: "url" },
    ]);
    expect(reply?.flags).toBe(MessageFlags.Ephemeral);
    expect(reply?.content).toMatch(/スパ.*1:54\.321/);
  });

  it("explains_each_refusal", async () => {
    const reply = async (result: SubmitTimeAttackResult) => (await run(result)).reply?.content;
    expect(await reply({ outcome: "not_faster", bestMs: 100_000 })).toContain("1:40.000");
    expect(await reply({ outcome: "invalid_time" })).toContain("1:54.321");
    expect(await reply({ outcome: "invalid_url" })).toContain("YouTube");
    expect(await reply({ outcome: "not_registered" })).toContain("/register");
    expect(await reply({ outcome: "already_pending" })).toContain("承認待ち");
    expect(await reply({ outcome: "banned" })).toContain("提出できません");
    expect(await reply({ outcome: "unknown_course" })).toContain("候補");
  });

  it("suggests_at_most_25_courses", async () => {
    const responses: unknown[][] = [];
    const interaction = {
      options: { getFocused: () => "s" },
      respond: async (choices: unknown[]) => void responses.push(choices),
    };
    const courses = Array.from({ length: 30 }, (_, index) => ({ id: `s${index}`, name: "S" }));
    await createCourseAutocompleteHandler((query) => (query === "s" ? courses : []))(
      interaction as unknown as AutocompleteInteraction,
    );
    expect(responses[0]).toHaveLength(25);
    expect(responses[0]?.[0]).toEqual({ name: "S", value: "s0" });
  });
});

describe("ta_review", () => {
  it("shows_staff_the_evidence_with_buttons_only_while_pending", () => {
    const pending = text(renderTaReview(PENDING));
    for (const part of ["スパ", "1:54.321", "P0001", "<@42>", PENDING.videoUrl, "#7"]) {
      expect(pending).toContain(part);
    }
    expect(pending).toContain("ta:approve:7");
    expect(pending).toContain("ta:reject:7");

    const rejected = renderTaReview(REJECTED);
    expect(rejected.components).toEqual([]);
    expect(text(rejected)).toContain("動画が非公開です");
    expect(text(rejected)).toContain("<@staff>");
  });

  it("approves_and_replaces_the_buttons_with_the_result", async () => {
    const reviews: TimeAttackReview[] = [];
    const { interaction, updates, replies } = fakeInteraction();
    await createTaApproveHandler((review) => {
      reviews.push(review);
      return { outcome: "reviewed", submission: { ...PENDING, status: "APPROVED" } };
    })(interaction as unknown as ButtonInteraction, customId("approve"));

    expect(reviews).toEqual([
      { submissionId: 7, staffDiscordId: "staff", decision: { status: "APPROVED" } },
    ]);
    expect(updates[0]?.components).toEqual([]);
    expect(replies).toEqual([]);
  });

  it("refreshes_the_message_and_tells_staff_when_someone_else_reviewed_first", async () => {
    const { interaction, updates, replies } = fakeInteraction();
    await createTaApproveHandler(() => ({ outcome: "already_reviewed", submission: REJECTED }))(
      interaction as unknown as ButtonInteraction,
      customId("approve"),
    );
    expect(text(updates[0])).toContain("動画が非公開です");
    expect(replies[0]).toMatchObject({
      flags: MessageFlags.Ephemeral,
      content: expect.stringContaining("処理済み"),
    });
  });

  it("asks_for_a_reason_before_rejecting", async () => {
    const button = fakeInteraction();
    await createTaRejectHandler()(
      button.interaction as unknown as ButtonInteraction,
      customId("reject"),
    );
    expect(button.modals[0]?.toJSON().custom_id).toBe("ta:reject_modal:7");

    const submitModal = async (reason: string) => {
      const reviews: TimeAttackReview[] = [];
      const modal = fakeInteraction({
        isFromMessage: () => true,
        fields: { getTextInputValue: () => reason },
      });
      await createTaRejectModalHandler((review) => {
        reviews.push(review);
        return { outcome: "reviewed", submission: REJECTED };
      })(modal.interaction as unknown as ModalSubmitInteraction, customId("reject_modal"));
      return { reviews, ...modal };
    };
    const rejected = await submitModal(" 動画が非公開です ");
    expect(rejected.reviews).toEqual([
      {
        submissionId: 7,
        staffDiscordId: "staff",
        decision: { status: "REJECTED", reason: "動画が非公開です" },
      },
    ]);
    expect(rejected.updates).toHaveLength(1);

    const blank = await submitModal("   ");
    expect(blank.reviews).toEqual([]);
    expect(blank.replies[0]?.content).toContain("理由");
  });
});

describe("admin_ta_revoke_command", () => {
  const run = async (result: RevokeTimeAttackResult) => {
    const { interaction, replies } = fakeInteraction({
      options: { getInteger: () => 7, getString: () => null },
    });
    const revocations: TimeAttackRevocation[] = [];
    await createAdminTaRevokeHandler((revocation) => {
      revocations.push(revocation);
      return result;
    })(interaction as unknown as ChatInputCommandInteraction);
    return { revocations, reply: replies[0] };
  };

  it("revokes_the_given_record_and_answers_only_staff", async () => {
    const { revocations, reply } = await run({
      outcome: "revoked",
      submission: { ...PENDING, status: "REVOKED" },
    });
    expect(revocations).toEqual([{ submissionId: 7, staffDiscordId: "staff", reason: null }]);
    expect(reply?.flags).toBe(MessageFlags.Ephemeral);
    expect(reply?.content).toMatch(/#7.*スパ.*1:54\.321/s);
  });

  it("explains_why_a_record_cannot_be_revoked", async () => {
    expect((await run({ outcome: "not_found" })).reply?.content).toContain("見つかりません");
    expect((await run({ outcome: "not_approved", status: "PENDING" })).reply?.content).toContain(
      "承認待ち",
    );
  });
});
