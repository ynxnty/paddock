import {
  type ChatInputCommandInteraction,
  EmbedBuilder,
  escapeMarkdown,
  TimestampStyles,
  time,
} from "discord.js";
import type { PlayerStatus, RegisterPlayerResult, UpdateIgnResult } from "../app/index.js";
import { formatPlayerId, IGN_MAX_LENGTH } from "../domain/index.js";
import { type CommandHandler, respondEphemeral } from "./router.js";

const STATUS_COLOR = 0x1f6feb;
const INVALID_IGN = `IGNは1〜${IGN_MAX_LENGTH}文字で入力してください。メンションは使えません。`;
export const NOT_REGISTERED = "まだ登録されていません。`/register` でIGNを登録してください。";
export const OTHER_NOT_REGISTERED = "このユーザーはまだ登録されていません。";

export function createRegisterHandler(
  register: (discordUserId: string, ign: string) => RegisterPlayerResult,
): CommandHandler {
  return async (interaction) => {
    const result = register(interaction.user.id, interaction.options.getString("ign", true));
    await respondEphemeral(interaction, registerMessage(result));
  };
}

export function createProfileIgnHandler(
  updateIgn: (discordUserId: string, ign: string) => UpdateIgnResult,
): CommandHandler {
  return async (interaction) => {
    const result = updateIgn(interaction.user.id, interaction.options.getString("ign", true));
    await respondEphemeral(interaction, updateIgnMessage(result));
  };
}

export function createStatusHandler(
  getStatus: (discordUserId: string) => PlayerStatus | undefined,
): CommandHandler {
  return async (interaction) => {
    const target = interaction.options.getUser("user");
    const status = getStatus((target ?? interaction.user).id);
    if (status === undefined) {
      await respondEphemeral(interaction, target === null ? NOT_REGISTERED : OTHER_NOT_REGISTERED);
      return;
    }
    const displayName =
      target === null
        ? serverDisplayName(interaction.member, interaction.user)
        : serverDisplayName(interaction.options.getMember("user"), target);
    await interaction.reply({ embeds: [renderPlayerStatus(displayName, status)] });
  };
}

export function renderPlayerStatus(displayName: string, status: PlayerStatus): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(STATUS_COLOR)
    .setTitle("Playerステータス")
    .addFields(
      { name: "Discord表示名", value: escapeUserText(displayName), inline: true },
      { name: "IGN", value: escapeUserText(status.ign), inline: true },
      { name: "Player ID", value: status.playerId, inline: true },
      { name: "現在MMR", value: String(status.mmr), inline: true },
      { name: "最高MMR", value: String(status.peakMmr), inline: true },
      { name: "前回レース日時", value: formatLastRace(status.lastRacedAt), inline: true },
      { name: "勝利数", value: String(status.wins), inline: true },
    );
}

function registerMessage(result: RegisterPlayerResult): string {
  switch (result.outcome) {
    case "registered":
      return `登録しました。Player ID: ${result.playerId} / IGN: ${escapeUserText(result.ign)} / MMR: ${result.mmr}`;
    case "already_registered":
      return `すでに登録済みです。Player ID: ${result.playerId} / IGN: ${escapeUserText(result.ign)}\nIGNは \`/profile ign\` で変更できます。`;
    case "invalid_ign":
      return INVALID_IGN;
  }
}

function updateIgnMessage(result: UpdateIgnResult): string {
  switch (result.outcome) {
    case "updated":
      return `IGNを ${escapeUserText(result.ign)} に変更しました（Player ID: ${result.playerId}）。`;
    case "not_registered":
      return NOT_REGISTERED;
    case "invalid_ign":
      return INVALID_IGN;
  }
}

function formatLastRace(lastRacedAt: number | null): string {
  return lastRacedAt === null
    ? "なし"
    : time(Math.floor(lastRacedAt / 1000), TimestampStyles.ShortDateTime);
}

/** `member` is null for users who left, and raw API data when the server is not cached. */
function serverDisplayName(
  member:
    | ChatInputCommandInteraction["member"]
    | ReturnType<ChatInputCommandInteraction["options"]["getMember"]>,
  user: { displayName: string },
): string {
  if (member === null) {
    return user.displayName;
  }
  return "displayName" in member ? member.displayName : (member.nick ?? user.displayName);
}

/** Identifies a Player to Staff by IGN, Player ID, and mention. */
export function describePlayer(player: {
  ign: string;
  playerId: number;
  discordUserId: string;
}): string {
  return `${escapeUserText(player.ign)}（${formatPlayerId(player.playerId)}） <@${player.discordUserId}>`;
}

export function escapeUserText(text: string): string {
  return escapeMarkdown(text, { maskedLink: true });
}
