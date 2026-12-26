import { MessageFlags } from "discord.js";
import type { RotationReport } from "../app/index.js";
import type { RotationAction } from "../domain/index.js";
import { renderPanel } from "./panels.js";
import type { CommandHandler } from "./router.js";

export function createAdminRotationHandler(
  runAction: (action: RotationAction) => Promise<RotationReport>,
): CommandHandler {
  return async (interaction) => {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const action = interaction.options.getString("action", true) === "reroll" ? "reroll" : "view";
    const { current, next, panelUpdated } = await runAction(action);
    const lines = [
      action === "reroll" ? "今週と次週のコースを再抽選しました。" : "現在のMap Rotationです。",
    ];
    if (!panelUpdated) {
      lines.push(
        "⚠️ 常設パネルの更新に失敗しました。Botのチャンネル権限を確認してください（自動で再試行します）",
      );
    }
    const { embeds } = renderPanel({ key: "rotation", current, next });
    await interaction.editReply({ content: lines.join("\n"), embeds });
  };
}
