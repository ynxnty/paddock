import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from "discord.js";
import type { SessionView } from "../app/index.js";
import { MINUTE_MS, QUEUE_COOLDOWN_MS } from "../domain/index.js";
import { encodeCustomId } from "./customId.js";
import { formatCourses } from "./panels.js";

const SESSION_COLOR = 0x1f6feb;

export interface SessionMessage {
  content: string;
  allowedMentions: { users: string[] };
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<ButtonBuilder>[];
}

/** The one message in a Session's thread, edited as the Session moves on. */
export function renderSessionMessage(view: SessionView): SessionMessage {
  const userIds = view.participants.map((participant) => participant.discordUserId);
  const embed = new EmbedBuilder()
    .setColor(SESSION_COLOR)
    .setTitle(`Session #${view.sessionId}`)
    .setDescription(describe(view))
    .addFields(
      { name: "参加者", value: formatParticipants(view) },
      { name: "投票対象のコース", value: formatCourses(view.courses) },
    );
  return {
    content: userIds.map(mention).join(" "),
    allowedMentions: { users: userIds },
    embeds: [embed],
    components: view.state === "READY_CHECK" ? [readyButton(view.sessionId)] : [],
  };
}

function describe({ state, expiresAt, participants }: SessionView): string {
  switch (state) {
    case "READY_CHECK": {
      const deadline = expiresAt === null ? "" : `<t:${Math.floor(expiresAt / 1000)}:R> までに`;
      return `${deadline}「参加確定」を押してください。全員が確定するとHostとコースを決めます。`;
    }
    case "CANCELLED":
      return participants.every((participant) => participant.ready)
        ? "このSessionは中止されました。"
        : `時間内に全員の参加が確定しなかったため、中止しました。確定済みのPlayerはMatch Queueの先頭に戻りました。未確定のPlayerは${QUEUE_COOLDOWN_MS / MINUTE_MS}分間参加できません。このスレッドはまもなく削除されます。`;
    default:
      return "全員の参加が確定しました。";
  }
}

function formatParticipants({ participants }: SessionView): string {
  return participants
    .map(({ discordUserId, ready }) => `${ready ? "✅" : "⬜"} ${mention(discordUserId)}`)
    .join("\n");
}

function mention(discordUserId: string): string {
  return `<@${discordUserId}>`;
}

function readyButton(sessionId: number): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(encodeCustomId({ domain: "session", action: "ready", id: String(sessionId) }))
      .setLabel("参加確定")
      .setStyle(ButtonStyle.Success),
  );
}
