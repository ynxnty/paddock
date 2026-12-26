import {
  describeRestriction,
  type PenaltyOverride,
  type SetPenaltyLevelResult,
} from "../app/index.js";
import { toPenaltyLevel } from "../domain/index.js";
import { type CommandHandler, respondEphemeral } from "./router.js";

export function createAdminPenaltyHandler(
  setLevel: (override: PenaltyOverride) => SetPenaltyLevelResult,
): CommandHandler {
  return async (interaction) => {
    const result = setLevel({
      targetId: interaction.options.getString("target_id", true),
      level: toPenaltyLevel(interaction.options.getInteger("level", true)),
      reason: interaction.options.getString("reason"),
      staffDiscordId: interaction.user.id,
    });
    await respondEphemeral(
      interaction,
      result.outcome === "updated"
        ? `${result.playerId} のPenalty Levelを ${result.level} に設定しました。\n${describeRestriction(result)}`
        : "対象のPlayerが見つかりません。Player IDを `P0001` の形式で入力してください。",
    );
  };
}
