import {
  ActionRowBuilder,
  ButtonBuilder,
  type ButtonInteraction,
  ButtonStyle,
  EmbedBuilder,
  TimestampStyles,
  time,
} from "discord.js";
import type { HistoryEntry, HistoryPage, SessionHistoryResult } from "../app/index.js";
import { encodeCustomId } from "./customId.js";
import { escapeUserText, NOT_REGISTERED, OTHER_NOT_REGISTERED } from "./players.js";
import { type CommandHandler, type ComponentHandler, respondEphemeral } from "./router.js";
import { formatCourse, formatMmrChange, mention } from "./sessionMessage.js";

const HISTORY_COLOR = 0x1f6feb;
const NO_SESSIONS = "完了済みのSessionはまだありません。";

export function createSessionHistoryHandler(
  findHistory: (discordUserId: string) => SessionHistoryResult,
): CommandHandler {
  return async (interaction) => {
    const target = interaction.options.getUser("user");
    const result = findHistory((target ?? interaction.user).id);
    switch (result.outcome) {
      case "page":
        await interaction.reply(renderHistoryPage(result));
        break;
      case "no_sessions":
        await respondEphemeral(interaction, NO_SESSIONS);
        break;
      case "not_registered":
        await respondEphemeral(
          interaction,
          target === null ? NOT_REGISTERED : OTHER_NOT_REGISTERED,
        );
        break;
    }
  };
}

export function createHistoryPageHandler(
  turnPage: (playerId: number, pageIndex: number) => SessionHistoryResult,
): ComponentHandler<ButtonInteraction> {
  return async (interaction, { id, arg }) => {
    const result = turnPage(Number(id), Number(arg));
    if (result.outcome === "page") {
      await interaction.update(renderHistoryPage(result));
    } else {
      await respondEphemeral(interaction, NO_SESSIONS);
    }
  };
}

export function renderHistoryPage({ player, pageIndex, pageCount, session }: HistoryPage): {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<ButtonBuilder>[];
} {
  const embed = new EmbedBuilder()
    .setColor(HISTORY_COLOR)
    // Discord shows no Markdown here, so the IGN must not be escaped.
    .setAuthor({ name: `${player.ign}（${player.playerId}）のSession履歴` })
    .setTitle(`Session #${session.id}`)
    // The standings of a full Session would not fit into a field.
    .setDescription(session.standings.map(formatEntry).join("\n"))
    .addFields(
      { name: "コース", value: formatCourse(session.course), inline: true },
      {
        name: "実施日時",
        value: time(Math.floor(session.completedAt / 1000), TimestampStyles.ShortDateTime),
        inline: true,
      },
    )
    .setFooter({ text: `${pageIndex + 1} / ${pageCount}（新しい順）` });
  const buttons = new ActionRowBuilder<ButtonBuilder>().addComponents(
    pageButton(player.id, pageIndex - 1)
      .setLabel("新しいSession")
      .setEmoji("◀️")
      .setDisabled(pageIndex === 0),
    pageButton(player.id, pageIndex + 1)
      .setLabel("古いSession")
      .setEmoji("▶️")
      .setDisabled(pageIndex === pageCount - 1),
  );
  return { embeds: [embed], components: [buttons] };
}

function formatEntry({ rank, playerId, ign, discordUserId, mmr }: HistoryEntry): string {
  const result = rank === null ? "DNF" : `${rank}位`;
  return `**${result}** ${playerId} ${escapeUserText(ign)} ${mention(discordUserId)} ${formatMmrChange(mmr)}`;
}

function pageButton(playerId: number, pageIndex: number): ButtonBuilder {
  return new ButtonBuilder()
    .setCustomId(
      encodeCustomId({
        domain: "history",
        action: "page",
        id: String(playerId),
        arg: String(pageIndex),
      }),
    )
    .setStyle(ButtonStyle.Secondary);
}
