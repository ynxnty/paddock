import {
  type ActionRowBuilder,
  type ButtonBuilder,
  type ButtonInteraction,
  EmbedBuilder,
  TimestampStyles,
  time,
} from "discord.js";
import type {
  ReportEntry,
  ReportReview,
  ReviewReportResult,
  SubmitReportResult,
} from "../app/index.js";
import {
  formatPlayerId,
  REPORT_CATEGORIES,
  type Report,
  type ReportCategory,
  type ReportParty,
} from "../domain/index.js";
import { REPORT_CATEGORY_LABELS } from "./commands.js";
import { readRecordId } from "./customId.js";
import { escapeUserText } from "./players.js";
import { REVIEW_STATUS_STYLES, reviewButtons } from "./review.js";
import { type CommandHandler, type ComponentHandler, respondEphemeral } from "./router.js";

const APPROVAL_EFFECTS: Record<ReportCategory, string> = {
  malicious: "対象のPenalty Levelを1加算し、対象に通知します。",
  unclean: "警告を記録し、対象に通知します。Penalty Levelは変わりません。",
};

export function createReportSubmitHandler(
  submit: (entry: ReportEntry) => SubmitReportResult,
): CommandHandler {
  return async (interaction) => {
    const result = submit({
      sessionId: interaction.options.getInteger("session_id", true),
      reporterDiscordId: interaction.user.id,
      targetId: interaction.options.getString("target_id", true),
      category: readCategory(interaction.options.getString("category", true)),
      videoUrl: interaction.options.getString("video_url", true),
    });
    await respondEphemeral(interaction, submitMessage(result));
  };
}

export function createReportReviewHandler(
  verdict: ReportReview["verdict"],
  review: (review: ReportReview) => ReviewReportResult,
): ComponentHandler<ButtonInteraction> {
  return async (interaction, customId) => {
    const result = review({
      reportId: readRecordId(customId),
      staffDiscordId: interaction.user.id,
      verdict,
    });
    if (result.outcome === "not_found") {
      await respondEphemeral(interaction, "対象の通報が見つかりません。");
      return;
    }
    await interaction.update(renderReportReview(result.report));
    if (result.outcome === "already_reviewed") {
      await respondEphemeral(interaction, "この通報はすでに処理済みです。");
    }
  };
}

/** The review message for Staff. The buttons disappear once the Report is reviewed. */
export function renderReportReview(report: Report): {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<ButtonBuilder>[];
} {
  const { label, color } = REVIEW_STATUS_STYLES[report.status];
  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(`通報 #${report.id}（${label}）`)
    .addFields(
      { name: "Session", value: `#${report.sessionId}`, inline: true },
      { name: "カテゴリ", value: REPORT_CATEGORY_LABELS[report.category], inline: true },
      { name: "対象", value: describeParty(report.target) },
      { name: "通報者", value: describeParty(report.reporter) },
      { name: "証拠動画", value: report.videoUrl },
      {
        name: "通報日時",
        value: time(Math.floor(report.createdAt / 1000), TimestampStyles.ShortDateTime),
      },
    );
  if (report.reviewedByDiscordId !== null) {
    embed.addFields({ name: "担当Staff", value: `<@${report.reviewedByDiscordId}>` });
  }
  if (report.status !== "PENDING") {
    return { embeds: [embed], components: [] };
  }
  embed.addFields({ name: "承認した場合", value: APPROVAL_EFFECTS[report.category] });
  return { embeds: [embed], components: [reviewButtons("report", report.id)] };
}

function describeParty({ ign, playerId, discordUserId }: ReportParty): string {
  return `${escapeUserText(ign)}（${formatPlayerId(playerId)}） <@${discordUserId}>`;
}

function readCategory(value: string): ReportCategory {
  const category = REPORT_CATEGORIES.find((known) => known === value);
  if (category === undefined) {
    throw new Error(`Unknown Report category: ${value}`);
  }
  return category;
}

function submitMessage(result: SubmitReportResult): string {
  switch (result.outcome) {
    case "submitted":
      return `通報 #${result.reportId} を受け付けました。Staffが動画を確認して判断します。`;
    case "invalid_url":
      return "証拠動画のURLを `https://` から入力してください（1024文字以内）。";
    case "session_not_found":
      return "Sessionが見つかりません。Session IDを確認してください。";
    case "not_participant":
      return "このSessionの参加者だけが通報できます。";
    case "self_report":
      return "自分自身は通報できません。";
    case "target_not_participant":
      return "対象がこのSessionの参加者ではありません。Player IDを `P0001` の形式で入力してください。";
    case "not_completed":
      return "完了したSessionだけを通報できます。";
    case "expired":
      return "Sessionの完了から48時間を過ぎたため、通報できません。";
    case "duplicate":
      return "このSessionの同じ対象はすでに通報済みです。";
  }
}
