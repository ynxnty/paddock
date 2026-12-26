import { type AnySelectMenuInteraction, EmbedBuilder } from "discord.js";
import type {
  ApproveResultsResult,
  DeclareRankResult,
  ProposeDnfResult,
  SubmitProofResult,
} from "../app/index.js";
import { PROOF_MAX_BYTES, type ProofImage } from "../domain/index.js";
import { type CommandHandler, type ComponentHandler, respondEphemeral } from "./router.js";
import {
  buttonHandler,
  denialMessage,
  readSessionId,
  type SessionAction,
} from "./sessionProgress.js";

export function createRankHandler(
  declare: (sessionId: number, discordUserId: string, rank: number) => DeclareRankResult,
): ComponentHandler<AnySelectMenuInteraction> {
  return async (interaction, customId) => {
    const rank = Number(interaction.values[0]);
    const { outcome } = declare(readSessionId(customId), interaction.user.id, rank);
    await respondEphemeral(interaction, rankMessage(outcome, rank));
  };
}

export function createDnfHandler(
  propose: (sessionId: number, discordUserId: string, targetPlayerId: number) => ProposeDnfResult,
): ComponentHandler<AnySelectMenuInteraction> {
  return async (interaction, customId) => {
    const targetPlayerId = Number(interaction.values[0]);
    const result = propose(readSessionId(customId), interaction.user.id, targetPlayerId);
    await respondEphemeral(interaction, dnfMessage(result));
  };
}

export const createApproveHandler = (approve: SessionAction<ApproveResultsResult>) =>
  buttonHandler(approve, (result) => {
    switch (result.outcome) {
      case "approved":
        return `結果を承認しました（${result.count} / ${result.needed}）。`;
      case "completed":
        return "結果を承認しました。必要な人数に達したため、結果が確定しました。";
      case "already_approved":
        return "すでに承認しています。";
      case "not_ready":
        return "まだ承認できません。全員分の順位またはDNFと、Result Proofをそろえてください。";
      case "is_dnf":
        return "DNFのPlayerは承認できません。完走した場合は、自分の順位を選び直してください。";
      default:
        return denialMessage(result.outcome);
    }
  });

/** Shows every accepted image to the whole thread. The Session message only has the latest one. */
export function createSessionProofHandler(
  submit: (threadId: string, discordUserId: string, image: ProofImage) => SubmitProofResult,
): CommandHandler {
  return async (interaction) => {
    const { url, name, contentType, size } = interaction.options.getAttachment("image", true);
    const image = { url, fileName: name, contentType, bytes: size };
    const result = submit(interaction.channelId, interaction.user.id, image);
    if (result.outcome !== "submitted") {
      await respondEphemeral(interaction, proofRefusal(result.outcome));
      return;
    }
    const embed = new EmbedBuilder()
      .setTitle(`Session #${result.sessionId} のResult Proof`)
      .setDescription(`提出者: <@${interaction.user.id}>`)
      .setImage(url);
    await interaction.reply({ embeds: [embed] });
  };
}

function rankMessage(outcome: DeclareRankResult["outcome"], rank: number): string {
  switch (outcome) {
    case "declared":
      return `${rank}位で申告しました。結果が確定するまで変更できます。`;
    case "unchanged":
      return `すでに${rank}位で申告しています。`;
    case "invalid":
      return "この順位は選べません。";
    default:
      return denialMessage(outcome);
  }
}

function dnfMessage(result: ProposeDnfResult): string {
  switch (result.outcome) {
    case "recorded":
      return `DNFへの投票を記録しました（${result.count} / ${result.needed}）。もう一度選ぶと取り消せます。`;
    case "withdrawn":
      return `DNFへの投票を取り消しました（${result.count} / ${result.needed}）。`;
    case "marked":
      return "DNFにしました。本人が順位を選び直すと解除されます。";
    case "disputed":
      return "DNFにしました。完走者が承認に必要な人数を下回ったため、Staffが確認します。";
    case "already_dnf":
      return "このPlayerはすでにDNFです。";
    case "unknown_player":
      return "このPlayerはSessionの参加者ではありません。";
    default:
      return denialMessage(result.outcome);
  }
}

function proofRefusal(outcome: Exclude<SubmitProofResult["outcome"], "submitted">): string {
  switch (outcome) {
    case "invalid_image":
      return "PNG、JPEG、WebPのいずれかの画像を提出してください。";
    case "image_too_large":
      return `画像は${PROOF_MAX_BYTES / 1024 / 1024}MB以下にしてください。`;
    case "not_a_session_thread":
      return "このコマンドは、Sessionのスレッド内で実行してください。";
    case "closed":
      return "Result Proofは、レース終了後の結果提出中か、Staffの確認中のみ受け付けます。";
    default:
      return denialMessage(outcome);
  }
}
