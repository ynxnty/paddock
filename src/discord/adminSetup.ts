import { MessageFlags } from "discord.js";
import { PANEL_KEYS, type PanelKey } from "../domain/index.js";
import { PANEL_TITLES } from "./panels.js";
import type { CommandHandler } from "./router.js";

export function createAdminSetupHandler(
  setupPanels: () => Promise<Record<PanelKey, boolean>>,
): CommandHandler {
  return async (interaction) => {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const results = await setupPanels();
    const lines = PANEL_KEYS.map((key) =>
      results[key]
        ? `✅ ${PANEL_TITLES[key]}`
        : `⚠️ ${PANEL_TITLES[key]}: 失敗しました。Botのチャンネル権限を確認してください（自動で再試行します）`,
    );
    await interaction.editReply(["常設パネルの設置結果", ...lines].join("\n"));
  };
}
