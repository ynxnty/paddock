import { type ButtonInteraction, type ChatInputCommandInteraction, MessageFlags } from "discord.js";
import { describe, expect, it } from "vitest";
import type {
  ReportEntry,
  ReportReview,
  ReviewReportResult,
  SubmitReportResult,
} from "../../src/app/index.js";
import {
  createReportReviewHandler,
  createReportSubmitHandler,
  renderReportReview,
} from "../../src/discord/index.js";
import type { Report } from "../../src/domain/index.js";

const PENDING: Report = {
  id: 7,
  sessionId: 3,
  category: "malicious",
  videoUrl: "https://youtu.be/dQw4w9WgXcQ",
  status: "PENDING",
  createdAt: 1_800_000_000_000,
  reviewedByDiscordId: null,
  reporter: { playerId: 1, discordUserId: "42", ign: "Alice" },
  target: { playerId: 2, discordUserId: "43", ign: "Bob" },
};
const APPROVED: Report = { ...PENDING, status: "APPROVED", reviewedByDiscordId: "staff" };

type Message = { content?: string; flags?: unknown; components?: unknown[] };

function fakeInteraction(extra: Record<string, unknown> = {}) {
  const replies: Message[] = [];
  const updates: Message[] = [];
  const interaction = {
    user: { id: "caller" },
    replied: false,
    deferred: false,
    reply: async (message: Message) => void replies.push(message),
    followUp: async (message: Message) => void replies.push(message),
    update: async (message: Message) => {
      interaction.replied = true;
      updates.push(message);
    },
    ...extra,
  };
  return { interaction, replies, updates };
}

const text = (value: unknown) => JSON.stringify(value);

describe("report_submit_command", () => {
  const run = async (result: SubmitReportResult) => {
    const strings: Record<string, string> = {
      target_id: "P0002",
      category: "unclean",
      video_url: "url",
    };
    const { interaction, replies } = fakeInteraction({
      options: { getInteger: () => 3, getString: (name: string) => strings[name] },
    });
    const entries: ReportEntry[] = [];
    await createReportSubmitHandler((entry) => {
      entries.push(entry);
      return result;
    })(interaction as unknown as ChatInputCommandInteraction);
    return { entries, reply: replies[0] };
  };

  it("passes_the_input_on_and_confirms_only_to_the_reporter", async () => {
    const { entries, reply } = await run({ outcome: "submitted", reportId: 7 });
    expect(entries).toEqual([
      {
        sessionId: 3,
        reporterDiscordId: "caller",
        targetId: "P0002",
        category: "unclean",
        videoUrl: "url",
      },
    ]);
    expect(reply?.flags).toBe(MessageFlags.Ephemeral);
    expect(reply?.content).toContain("#7");
  });

  it("explains_each_refusal", async () => {
    const explanations = {
      invalid_url: "https://",
      session_not_found: "Session ID",
      not_participant: "参加者だけ",
      self_report: "自分自身",
      target_not_participant: "P0001",
      not_completed: "完了したSession",
      expired: "48時間",
      duplicate: "通報済み",
    } as const;
    for (const [outcome, part] of Object.entries(explanations)) {
      const { reply } = await run({ outcome: outcome as keyof typeof explanations });
      expect(reply?.content).toContain(part);
      expect(reply?.flags).toBe(MessageFlags.Ephemeral);
    }
  });
});

describe("report_review", () => {
  const press = async (verdict: ReportReview["verdict"], result: ReviewReportResult) => {
    const reviews: ReportReview[] = [];
    const { interaction, ...sent } = fakeInteraction();
    await createReportReviewHandler(verdict, (review) => {
      reviews.push(review);
      return result;
    })(interaction as unknown as ButtonInteraction, {
      domain: "report",
      action: "approve",
      id: "7",
    });
    return { reviews, ...sent };
  };

  it("shows_staff_the_evidence_with_buttons_only_while_pending", () => {
    const pending = text(renderReportReview(PENDING));
    for (const part of ["#7", "#3", "悪質妨害", "P0001", "<@42>", "P0002", "<@43>"]) {
      expect(pending).toContain(part);
    }
    expect(pending).toContain(PENDING.videoUrl);
    expect(pending).toContain("report:approve:7");
    expect(pending).toContain("report:reject:7");

    const approved = renderReportReview(APPROVED);
    expect(approved.components).toEqual([]);
    expect(text(approved)).toContain("<@staff>");
  });

  it("says_what_an_approval_does_for_each_category", () => {
    expect(text(renderReportReview(PENDING))).toContain("1加算");
    expect(text(renderReportReview({ ...PENDING, category: "unclean" }))).toContain(
      "Penalty Levelは変わりません",
    );
  });

  it("passes_the_verdict_on_and_replaces_the_buttons_with_the_result", async () => {
    for (const verdict of ["APPROVED", "REJECTED"] as const) {
      const report = { ...APPROVED, status: verdict };
      const { reviews, updates, replies } = await press(verdict, { outcome: "reviewed", report });
      expect(reviews).toEqual([{ reportId: 7, staffDiscordId: "caller", verdict }]);
      expect(updates[0]?.components).toEqual([]);
      expect(replies).toEqual([]);
    }
  });

  it("refreshes_the_message_and_tells_staff_when_someone_else_reviewed_first", async () => {
    const late = await press("REJECTED", { outcome: "already_reviewed", report: APPROVED });
    expect(text(late.updates[0])).toContain("承認済み");
    expect(late.replies[0]).toMatchObject({
      flags: MessageFlags.Ephemeral,
      content: expect.stringContaining("処理済み"),
    });

    const missing = await press("APPROVED", { outcome: "not_found" });
    expect(missing.updates).toEqual([]);
    expect(missing.replies[0]?.content).toContain("見つかりません");
  });
});
