import type { ButtonInteraction } from "discord.js";
import {
  type ConfirmReadyResult,
  describeRestriction,
  type JoinQueueResult,
  type LeaveQueueResult,
} from "../app/index.js";
import { MINUTE_MS, READY_CHECK_MS } from "../domain/index.js";
import { NOT_REGISTERED } from "./players.js";
import { type ComponentHandler, respondEphemeral } from "./router.js";

export function createQueueJoinHandler(
  join: (discordUserId: string) => JoinQueueResult,
): ComponentHandler<ButtonInteraction> {
  return async (interaction) => {
    await respondEphemeral(interaction, joinMessage(join(interaction.user.id)));
  };
}

export function createQueueLeaveHandler(
  leave: (discordUserId: string) => LeaveQueueResult,
): ComponentHandler<ButtonInteraction> {
  return async (interaction) => {
    const { outcome } = leave(interaction.user.id);
    await respondEphemeral(
      interaction,
      outcome === "left" ? "Match Queueから退出しました。" : "Match Queueに参加していません。",
    );
  };
}

export function createSessionReadyHandler(
  confirm: (sessionId: number, discordUserId: string) => ConfirmReadyResult,
): ComponentHandler<ButtonInteraction> {
  return async (interaction, customId) => {
    const result = confirm(Number(customId.id), interaction.user.id);
    await respondEphemeral(interaction, readyMessage(result));
  };
}

function joinMessage(result: JoinQueueResult): string {
  switch (result.outcome) {
    case "joined":
      return `Match Queueに参加しました（待機中: ${result.waitingCount}人）。`;
    case "matched":
      return `Session #${result.sessionId} が始まります。招待されたスレッドで${READY_CHECK_MS / MINUTE_MS}分以内に「参加確定」を押してください。`;
    case "already_queued":
      return "すでにMatch Queueに参加しています。";
    case "not_registered":
      return NOT_REGISTERED;
    case "restricted":
      return `Match Queueへの参加が制限されています。\n${describeRestriction(result)}`;
    case "cooldown":
      return `参加確定がなかったため、<t:${Math.ceil(result.until / 1000)}:T> までMatch Queueに参加できません。`;
    case "in_session":
      return `Session #${result.sessionId} に参加中のため、Match Queueに参加できません。`;
  }
}

function readyMessage(result: ConfirmReadyResult): string {
  switch (result.outcome) {
    case "confirmed":
      return `参加を確定しました（${result.readyCount} / ${result.playerCount}）。`;
    case "already_confirmed":
      return "すでに参加を確定しています。";
    case "not_participant":
      return "このSessionの参加者ではありません。";
    case "closed":
      return "参加確定の受付は終了しました。";
  }
}
