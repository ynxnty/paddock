import {
  ActionRowBuilder,
  ButtonBuilder,
  type ButtonInteraction,
  ButtonStyle,
  EmbedBuilder,
  LabelBuilder,
  ModalBuilder,
  type ModalMessageModalSubmitInteraction,
  type ModalSubmitInteraction,
  TextInputBuilder,
  TextInputStyle,
  TimestampStyles,
  time,
} from "discord.js";
import type {
  CourseChoice,
  ReviewTimeAttackResult,
  RevokeTimeAttackResult,
  SubmitTimeAttackResult,
  TimeAttackEntry,
  TimeAttackReview,
  TimeAttackRevocation,
} from "../app/index.js";
import {
  formatLapTime,
  formatPlayerId,
  type TaSubmission,
  type TaSubmissionStatus,
} from "../domain/index.js";
import { REASON_MAX_LENGTH } from "./commands.js";
import { encodeCustomId, type ParsedCustomId } from "./customId.js";
import { escapeUserText, NOT_REGISTERED } from "./players.js";
import {
  type AutocompleteHandler,
  type CommandHandler,
  type ComponentHandler,
  respondEphemeral,
} from "./router.js";

const MAX_CHOICES = 25;
const REASON_FIELD = "reason";
const NOT_FOUND = "対象のタイムアタック記録が見つかりません。";

const STATUS_STYLES: Record<TaSubmissionStatus, { label: string; color: number }> = {
  PENDING: { label: "承認待ち", color: 0xd29922 },
  APPROVED: { label: "承認済み", color: 0x238636 },
  REJECTED: { label: "却下", color: 0xda3633 },
  REVOKED: { label: "取消済み", color: 0x6e7681 },
};

type Review = (review: TimeAttackReview) => ReviewTimeAttackResult;

export function createTaSubmitHandler(
  submit: (entry: TimeAttackEntry) => SubmitTimeAttackResult,
): CommandHandler {
  return async (interaction) => {
    const result = submit({
      discordUserId: interaction.user.id,
      courseId: interaction.options.getString("course", true),
      time: interaction.options.getString("time", true),
      videoUrl: interaction.options.getString("video_url", true),
    });
    await respondEphemeral(interaction, submitMessage(result));
  };
}

export function createCourseAutocompleteHandler(
  listChoices: (text: string) => CourseChoice[],
): AutocompleteHandler {
  return async (interaction) => {
    const choices = listChoices(interaction.options.getFocused()).slice(0, MAX_CHOICES);
    await interaction.respond(choices.map(({ id, name }) => ({ name, value: id })));
  };
}

export function createTaApproveHandler(review: Review): ComponentHandler<ButtonInteraction> {
  return async (interaction, customId) => {
    const result = review({
      submissionId: readSubmissionId(customId),
      staffDiscordId: interaction.user.id,
      decision: { status: "APPROVED" },
    });
    await showReviewResult(interaction, result);
  };
}

export function createTaRejectHandler(): ComponentHandler<ButtonInteraction> {
  return async (interaction, customId) => {
    const submissionId = readSubmissionId(customId);
    const reason = new TextInputBuilder()
      .setCustomId(REASON_FIELD)
      .setStyle(TextInputStyle.Paragraph)
      .setMaxLength(REASON_MAX_LENGTH)
      .setRequired(true);
    await interaction.showModal(
      new ModalBuilder()
        .setCustomId(taCustomId("reject_modal", submissionId))
        .setTitle(`タイムアタック記録 #${submissionId} の却下`)
        .addLabelComponents(
          new LabelBuilder()
            .setLabel("却下理由（提出者に通知されます）")
            .setTextInputComponent(reason),
        ),
    );
  };
}

export function createTaRejectModalHandler(
  review: Review,
): ComponentHandler<ModalSubmitInteraction> {
  return async (interaction, customId) => {
    if (!interaction.isFromMessage()) {
      throw new Error("The rejection modal must be opened from a review message");
    }
    const reason = interaction.fields.getTextInputValue(REASON_FIELD).trim();
    if (reason === "") {
      await respondEphemeral(interaction, "却下理由を入力してください。");
      return;
    }
    const result = review({
      submissionId: readSubmissionId(customId),
      staffDiscordId: interaction.user.id,
      decision: { status: "REJECTED", reason },
    });
    await showReviewResult(interaction, result);
  };
}

export function createAdminTaRevokeHandler(
  revoke: (revocation: TimeAttackRevocation) => RevokeTimeAttackResult,
): CommandHandler {
  return async (interaction) => {
    const submissionId = interaction.options.getInteger("record_id", true);
    const result = revoke({
      submissionId,
      staffDiscordId: interaction.user.id,
      reason: interaction.options.getString("reason"),
    });
    await respondEphemeral(interaction, revokeMessage(submissionId, result));
  };
}

/** The review message for Staff. The buttons disappear once the submission is reviewed. */
export function renderTaReview(submission: TaSubmission): {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<ButtonBuilder>[];
} {
  const { label, color } = STATUS_STYLES[submission.status];
  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(`タイムアタック記録 #${submission.id}（${label}）`)
    .addFields(
      { name: "コース", value: submission.courseName, inline: true },
      { name: "タイム", value: formatLapTime(submission.timeMs), inline: true },
      {
        name: "Player",
        value: `${escapeUserText(submission.ign)}（${formatPlayerId(submission.playerId)}） <@${submission.discordUserId}>`,
      },
      { name: "動画", value: submission.videoUrl },
      {
        name: "提出日時",
        value: time(Math.floor(submission.submittedAt / 1000), TimestampStyles.ShortDateTime),
      },
    );
  if (submission.reviewedByDiscordId !== null) {
    embed.addFields({ name: "担当Staff", value: `<@${submission.reviewedByDiscordId}>` });
  }
  if (submission.reason !== null) {
    embed.addFields({ name: "理由", value: submission.reason });
  }
  return {
    embeds: [embed],
    components: submission.status === "PENDING" ? [reviewButtons(submission.id)] : [],
  };
}

function reviewButtons(submissionId: number): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(taCustomId("approve", submissionId))
      .setLabel("承認")
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(taCustomId("reject", submissionId))
      .setLabel("却下")
      .setStyle(ButtonStyle.Danger),
  );
}

async function showReviewResult(
  interaction: ButtonInteraction | ModalMessageModalSubmitInteraction,
  result: ReviewTimeAttackResult,
): Promise<void> {
  if (result.outcome === "not_found") {
    await respondEphemeral(interaction, NOT_FOUND);
    return;
  }
  await interaction.update(renderTaReview(result.submission));
  if (result.outcome === "already_reviewed") {
    await respondEphemeral(interaction, "この記録はすでに処理済みです。");
  }
}

function submitMessage(result: SubmitTimeAttackResult): string {
  switch (result.outcome) {
    case "submitted":
      return `${result.courseName} / ${formatLapTime(result.timeMs)} を提出しました。Staffの確認後に結果をお知らせします。`;
    case "invalid_time":
      return "タイムは `1:54.321` の形式で、ミリ秒まで入力してください。";
    case "invalid_url":
      return "YouTubeの動画URLを入力してください（例: `https://youtu.be/...`）。";
    case "unknown_course":
      return "コースが見つかりません。入力中に表示される候補から選んでください。";
    case "not_registered":
      return NOT_REGISTERED;
    case "banned":
      return "Penalty Level 5のため、タイムアタック記録を提出できません。";
    case "already_pending":
      return "このコースには承認待ちの記録があります。結果が出てから提出してください。";
    case "not_faster":
      return `承認済みの自己ベスト ${formatLapTime(result.bestMs)} より速いタイムのみ提出できます。`;
  }
}

function revokeMessage(submissionId: number, result: RevokeTimeAttackResult): string {
  switch (result.outcome) {
    case "revoked": {
      const { courseName, timeMs, ign } = result.submission;
      return `記録 #${submissionId}（${courseName} / ${formatLapTime(timeMs)} / ${escapeUserText(ign)}）を取り消しました。ランキングとRecord Holderロールを更新します。`;
    }
    case "not_approved":
      return `記録 #${submissionId} は「${STATUS_STYLES[result.status].label}」のため、取り消せません。`;
    case "not_found":
      return NOT_FOUND;
  }
}

function taCustomId(action: "approve" | "reject" | "reject_modal", submissionId: number): string {
  return encodeCustomId({ domain: "ta", action, id: String(submissionId) });
}

function readSubmissionId({ id }: ParsedCustomId): number {
  const submissionId = Number(id);
  if (!Number.isSafeInteger(submissionId)) {
    throw new Error(`Invalid submission ID: ${id}`);
  }
  return submissionId;
}
