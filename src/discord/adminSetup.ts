import { MessageFlags } from "discord.js";
import { PANEL_KEYS, type PanelKey } from "../domain/index.js";
import type { CommandHandler } from "./router.js";

const PANEL_LABELS: Record<PanelKey, string> = {
  queue: "Match Queue",
  rotation: "Map Rotation",
  ta_ranking: "タイムアタック ランキング",
};

export function createAdminSetupHandler(
  setupPanels: () => Promise<Record<PanelKey, boolean>>,
): CommandHandler {
  return async (interaction) => {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const results = await setupPanels();
    const lines = PANEL_KEYS.map((key) =>
      results[key]
        ? `✅ ${PANEL_LABELS[key]}`
        : `⚠️ ${PANEL_LABELS[key]}: 失敗しました。Botのチャンネル権限を確認してください（自動で再試行します）`,
    );
    await interaction.editReply(["常設パネルの設置結果", ...lines].join("\n"));
  };
}
