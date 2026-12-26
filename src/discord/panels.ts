import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from "discord.js";
import type { PanelCourse, PanelView, RankedCourse } from "../app/index.js";
import { formatLapTime, type PanelKey } from "../domain/index.js";
import { encodeCustomId } from "./customId.js";
import { escapeUserText } from "./players.js";

export const PANEL_TITLES: Record<PanelKey, string> = {
  queue: "Match Queue",
  rotation: "Map Rotation",
  ta_ranking: "タイムアタック ランキング",
};

const PANEL_COLOR = 0x1f6feb;
const FIELD_VALUE_MAX_LENGTH = 1024;

export interface PanelMessage {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<ButtonBuilder>[];
}

export function renderPanel(view: PanelView): PanelMessage {
  const embed = new EmbedBuilder().setColor(PANEL_COLOR).setTitle(PANEL_TITLES[view.key]);
  switch (view.key) {
    case "queue":
      embed
        .setDescription(
          `${view.sessionPlayerCount}人集まるとSessionが始まります。下のボタンから参加・退出できます。`,
        )
        .addFields({ name: "待機中", value: `${view.waitingCount} / ${view.sessionPlayerCount}` });
      return { embeds: [embed], components: [queueButtons()] };
    case "rotation":
      embed
        .setDescription("毎週月曜 00:00（日本時間）に更新されます。")
        .addFields(
          { name: "今週のコース", value: formatCourses(view.current) },
          { name: "次週のコース", value: formatCourses(view.next) },
        );
      return { embeds: [embed], components: [] };
    case "ta_ranking":
      if (view.courses === null) {
        embed.setDescription("今週のコースが決まると、ここにランキングが表示されます。");
      } else {
        embed.addFields(view.courses.flatMap(rankingFields));
      }
      return { embeds: [embed], components: [] };
  }
}

/** A long ranking continues in unnamed fields, because Discord limits the length of each one. */
function rankingFields({ name, ranking }: RankedCourse): { name: string; value: string }[] {
  if (ranking.length === 0) {
    return [{ name, value: "承認済みの記録はありません" }];
  }
  const values: string[] = [];
  for (const [index, { ign, timeMs }] of ranking.entries()) {
    const line = `**${index + 1}位** \`${formatLapTime(timeMs)}\` ${escapeUserText(ign)}`;
    const extended = [...values.slice(-1), line].join("\n");
    if (index > 0 && extended.length <= FIELD_VALUE_MAX_LENGTH) {
      values[values.length - 1] = extended;
    } else {
      values.push(line);
    }
  }
  return values.map((value, index) => ({ name: index === 0 ? name : "\u200b", value }));
}

function queueButtons(): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(encodeCustomId({ domain: "queue", action: "join" }))
      .setLabel("参加する")
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(encodeCustomId({ domain: "queue", action: "leave" }))
      .setLabel("退出する")
      .setStyle(ButtonStyle.Secondary),
  );
}

export function formatCourses(courses: PanelCourse[] | null): string {
  if (courses === null || courses.length === 0) {
    return "未定";
  }
  return courses.map((course) => `・${course.name}（${course.laps}周）`).join("\n");
}
