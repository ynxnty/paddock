import {
  type ButtonInteraction,
  LabelBuilder,
  ModalBuilder,
  type ModalSubmitInteraction,
  TextInputBuilder,
  TextInputStyle,
} from "discord.js";
import type {
  DisputeCheck,
  FileDisputeResult,
  ResolveDisputeResult,
  StaffResolution,
} from "../app/index.js";
import {
  DISPUTE_RESOLUTIONS,
  type DisputeResolution,
  formatPlayerId,
  type StandingsProblems,
} from "../domain/index.js";
import { REASON_MAX_LENGTH } from "./commands.js";
import { escapeUserText } from "./players.js";
import { type CommandHandler, type ComponentHandler, respondEphemeral } from "./router.js";
import { sessionCustomId } from "./sessionMessage.js";
import { denialMessage, readSessionId, type SessionAction } from "./sessionProgress.js";

const REASON_FIELD = "reason";

const QUOTE_MAX_LENGTH = 200;

const RANKS_FORMAT =
  "`ranks` には、参加者全員のPlayer IDを1位から順に並べ、DNFのPlayerは `DNF` の後に続けてください（例: `P0003 P0001 DNF P0002`）。";

const RESOLVED_TEXTS: Record<DisputeResolution, string> = {
  finalize: "の結果を確定しました。MMRとDNFによるPenalty Levelを反映しました。",
  reopen: "を結果提出に差し戻しました。承認は全員分やり直しです。",
  void: "を無効にしました。MMRとPenalty Levelは変わりません。",
};

/** Opens the modal that asks for a reason, for participants only. */
export function createDisputeButtonHandler(
  check: SessionAction<DisputeCheck>,
): ComponentHandler<ButtonInteraction> {
  return async (interaction, customId) => {
    const sessionId = readSessionId(customId);
    const { outcome } = check(sessionId, interaction.user.id);
    if (outcome !== "allowed") {
      await respondEphemeral(interaction, denialMessage(outcome));
      return;
    }
    const input = new TextInputBuilder()
      .setCustomId(REASON_FIELD)
      .setStyle(TextInputStyle.Paragraph)
      .setMaxLength(REASON_MAX_LENGTH)
      .setRequired(true);
    await interaction.showModal(
      new ModalBuilder()
        .setCustomId(sessionCustomId("dispute", sessionId))
        .setTitle(`Session #${sessionId} の異議申し立て`)
        .addLabelComponents(
          new LabelBuilder().setLabel("理由（Staffに通知されます）").setTextInputComponent(input),
        ),
    );
  };
}

export function createDisputeModalHandler(
  file: (sessionId: number, discordUserId: string, reason: string) => FileDisputeResult,
): ComponentHandler<ModalSubmitInteraction> {
  return async (interaction, customId) => {
    const reason = interaction.fields.getTextInputValue(REASON_FIELD).trim();
    if (reason === "") {
      await respondEphemeral(interaction, "理由を入力してください。");
      return;
    }
    const { outcome } = file(readSessionId(customId), interaction.user.id, reason);
    await respondEphemeral(
      interaction,
      outcome === "disputed"
        ? "異議申し立てを受け付けました。Staffが確認するまでお待ちください。"
        : denialMessage(outcome),
    );
  };
}

export function createSessionResolveHandler(
  resolve: (resolution: StaffResolution) => ResolveDisputeResult,
): CommandHandler {
  return async (interaction) => {
    const sessionId = interaction.options.getInteger("session_id", true);
    const action = readResolution(interaction.options.getString("action", true));
    const result = resolve({
      sessionId,
      action,
      ranks: interaction.options.getString("ranks"),
      staffDiscordId: interaction.user.id,
    });
    await respondEphemeral(interaction, resolveMessage(sessionId, action, result));
  };
}

function readResolution(value: string): DisputeResolution {
  const action = DISPUTE_RESOLUTIONS.find((resolution) => resolution === value);
  if (action === undefined) {
    throw new Error(`Unknown resolution: ${value}`);
  }
  return action;
}

function resolveMessage(
  sessionId: number,
  action: DisputeResolution,
  result: ResolveDisputeResult,
): string {
  switch (result.outcome) {
    case "resolved":
      return `Session #${sessionId} ${RESOLVED_TEXTS[action]}`;
    case "not_found":
      return `Session #${sessionId} が見つかりません。`;
    case "not_disputed":
      return `Session #${sessionId} は ${result.state} のため、解決できません。DISPUTEDのSessionのみ対象です。`;
    case "no_proof":
      return "Result Proofがないため、確定できません。参加者にスレッド内で `/session proof` による提出を依頼するか、`void` で無効にしてください。";
    case "ranks_required":
      return RANKS_FORMAT;
    case "invalid_ranks":
      return [...describeProblems(result.problems), RANKS_FORMAT].join("\n");
  }
}

/** Normalized input can be much longer than what was typed, and a reply is limited to 2000 characters. */
function quoteUnreadable(words: string[]): string[] {
  return words.length === 0 ? [] : [escapeUserText(words.join(" ").slice(0, QUOTE_MAX_LENGTH))];
}

function describeProblems(problems: StandingsProblems): string[] {
  const { unreadable, strangerPlayerIds, repeatedPlayerIds, missingPlayerIds } = problems;
  const lists: [string, string[]][] = [
    ["読み取れない入力", quoteUnreadable(unreadable)],
    ["参加者ではないPlayer", strangerPlayerIds.map(formatPlayerId)],
    ["重複しているPlayer", repeatedPlayerIds.map(formatPlayerId)],
    ["不足しているPlayer", missingPlayerIds.map(formatPlayerId)],
  ];
  const lines = lists
    .filter(([, items]) => items.length > 0)
    .map(([label, items]) => `⚠️ ${label}: ${items.join("、")}`);
  if (!problems.hasFinishers) {
    lines.push("⚠️ 完走者がいません。全員がDNFの場合は `void` を使ってください。");
  }
  return lines;
}
