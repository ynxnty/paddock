import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from "discord.js";
import type { PanelCourse, PanelView } from "../app/index.js";
import { encodeCustomId } from "./customId.js";

const PANEL_COLOR = 0x1f6feb;

export interface PanelMessage {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<ButtonBuilder>[];
}

export function renderPanel(view: PanelView): PanelMessage {
  const embed = new EmbedBuilder().setColor(PANEL_COLOR);
  switch (view.key) {
    case "queue":
      embed
        .setTitle("Match Queue")
        .setDescription(
          `${view.sessionPlayerCount}人集まるとSessionが始まります。下のボタンから参加・退出できます。`,
        )
        .addFields({ name: "待機中", value: `${view.waitingCount} / ${view.sessionPlayerCount}` });
      return { embeds: [embed], components: [queueButtons()] };
    case "rotation":
      embed
        .setTitle("Map Rotation")
        .setDescription("毎週月曜 00:00（日本時間）に更新されます。")
        .addFields(
          { name: "今週のコース", value: formatCourses(view.current) },
          { name: "次週のコース", value: formatCourses(view.next) },
        );
      return { embeds: [embed], components: [] };
    case "ta_ranking":
      embed.setTitle("タイムアタック ランキング");
      if (view.courses === null) {
        embed.setDescription("今週のコースが決まると、ここにランキングが表示されます。");
      } else {
        embed.addFields(
          view.courses.map((course) => ({
            name: course.name,
            value: "承認済みの記録はありません",
          })),
        );
      }
      return { embeds: [embed], components: [] };
  }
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

function formatCourses(courses: PanelCourse[] | null): string {
  if (courses === null || courses.length === 0) {
    return "未定";
  }
  return courses.map((course) => `・${course.name}（${course.laps}周）`).join("\n");
}
