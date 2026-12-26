import {
  type AnySelectMenuInteraction,
  type ButtonInteraction,
  LabelBuilder,
  ModalBuilder,
  type ModalSubmitInteraction,
  TextInputBuilder,
  TextInputStyle,
} from "discord.js";
import type {
  CourseVoteResult,
  DeclineHostResult,
  FinishRaceResult,
  HostChangeResult,
  MajorityVoteResult,
  ParticipationDenial,
  RoomIdEntryCheck,
  RoomIdResult,
  VolunteerResult,
} from "../app/index.js";
import type { ParsedCustomId } from "./customId.js";
import { type ComponentHandler, respondEphemeral } from "./router.js";
import { sessionCustomId } from "./sessionMessage.js";

const ROOM_ID_FIELD = "room_id";
/** Leaves space for separators between the 16 digits. */
const ROOM_ID_INPUT_MAX_LENGTH = 32;

const NOT_HOST = "この操作はHostのみ実行できます。";

export type SessionAction<T> = (sessionId: number, discordUserId: string) => T;

export function createCourseVoteHandler(
  vote: (sessionId: number, discordUserId: string, courseId: string) => CourseVoteResult,
): ComponentHandler<AnySelectMenuInteraction> {
  return async (interaction, customId) => {
    const [courseId = ""] = interaction.values;
    const { outcome } = vote(readSessionId(customId), interaction.user.id, courseId);
    await respondEphemeral(interaction, courseVoteMessage(outcome));
  };
}

export const createHostDeclineHandler = (decline: SessionAction<DeclineHostResult>) =>
  buttonHandler(decline, ({ outcome }) => {
    switch (outcome) {
      case "replaced":
        return "Hostを辞退しました。新しいHostを選びました。";
      case "cancelled":
        return "Hostを辞退しました。引き受けるPlayerがいないため、Sessionを中止しました。";
      case "not_host":
        return NOT_HOST;
      default:
        return denialMessage(outcome);
    }
  });

export const createHostVolunteerHandler = (volunteer: SessionAction<VolunteerResult>) =>
  buttonHandler(volunteer, ({ outcome }) => {
    switch (outcome) {
      case "volunteered":
        return "Hostに立候補しました。Hostが交代するときに、立候補者から優先して選びます。";
      case "already_volunteered":
        return "すでにHostに立候補しています。";
      case "already_host":
        return "すでにHostです。";
      default:
        return denialMessage(outcome);
    }
  });

export const createHostChangeHandler = (request: SessionAction<HostChangeResult>) =>
  buttonHandler(request, (result) =>
    result.outcome === "is_host"
      ? "Host自身は「Hostを辞退」を押してください。"
      : majorityVoteMessage(
          result,
          "Hostの変更の要求",
          "過半数が要求したため、Hostを変更しました。",
        ),
  );

export const createCancelVoteHandler = (
  vote: SessionAction<MajorityVoteResult | ParticipationDenial>,
) =>
  buttonHandler(vote, (result) =>
    majorityVoteMessage(result, "中止への同意", "過半数が同意したため、Sessionを中止しました。"),
  );

export const createFinishRaceHandler = (finish: SessionAction<FinishRaceResult>) =>
  buttonHandler(finish, (result) =>
    result.outcome === "too_early"
      ? `Host以外が進められるのは <t:${Math.ceil(result.opensAt / 1000)}:T> 以降です。`
      : majorityVoteMessage(result, "レース終了への同意", "結果の提出に進みます。"),
  );

/** Opens the modal, for the Host only. */
export function createRoomIdButtonHandler(
  check: SessionAction<RoomIdEntryCheck>,
): ComponentHandler<ButtonInteraction> {
  return async (interaction, customId) => {
    const sessionId = readSessionId(customId);
    const { outcome } = check(sessionId, interaction.user.id);
    if (outcome !== "allowed") {
      const message = outcome === "not_host" ? NOT_HOST : denialMessage(outcome);
      await respondEphemeral(interaction, message);
      return;
    }
    const input = new TextInputBuilder()
      .setCustomId(ROOM_ID_FIELD)
      .setStyle(TextInputStyle.Short)
      .setMaxLength(ROOM_ID_INPUT_MAX_LENGTH)
      .setRequired(true);
    await interaction.showModal(
      new ModalBuilder()
        .setCustomId(sessionCustomId("room_modal", sessionId))
        .setTitle(`Session #${sessionId} のルームID`)
        .addLabelComponents(
          new LabelBuilder().setLabel("ルームID（16桁の数字）").setTextInputComponent(input),
        ),
    );
  };
}

export function createRoomIdModalHandler(
  submit: (sessionId: number, discordUserId: string, roomId: string) => RoomIdResult,
): ComponentHandler<ModalSubmitInteraction> {
  return async (interaction, customId) => {
    const input = interaction.fields.getTextInputValue(ROOM_ID_FIELD);
    const { outcome } = submit(readSessionId(customId), interaction.user.id, input);
    await respondEphemeral(interaction, roomIdMessage(outcome));
  };
}

export function buttonHandler<T>(
  perform: SessionAction<T>,
  describe: (result: T) => string,
): ComponentHandler<ButtonInteraction> {
  return async (interaction, customId) => {
    const result = perform(readSessionId(customId), interaction.user.id);
    await respondEphemeral(interaction, describe(result));
  };
}

function courseVoteMessage(outcome: CourseVoteResult["outcome"]): string {
  switch (outcome) {
    case "voted":
      return "投票しました。締切までは変更できます。";
    case "unknown_course":
      return "このコースは投票対象ではありません。";
    default:
      return denialMessage(outcome);
  }
}

function roomIdMessage(outcome: RoomIdResult["outcome"]): string {
  switch (outcome) {
    case "started":
      return "ルームIDを参加者に通知しました。間違えた場合は「ルームIDを修正」から変更できます。";
    case "corrected":
      return "ルームIDを修正し、参加者に通知しました。";
    case "unchanged":
      return "入力されたルームIDは現在と同じです。";
    case "invalid":
      return "ルームIDは16桁の数字で入力してください。";
    case "not_host":
      return NOT_HOST;
    default:
      return denialMessage(outcome);
  }
}

function majorityVoteMessage(
  result: MajorityVoteResult | ParticipationDenial,
  subject: string,
  passed: string,
): string {
  switch (result.outcome) {
    case "recorded":
      return `${subject}を記録しました（${result.count} / ${result.needed}）。もう一度押すと取り消せます。`;
    case "withdrawn":
      return `${subject}を取り消しました（${result.count} / ${result.needed}）。`;
    case "passed":
      return passed;
    default:
      return denialMessage(result.outcome);
  }
}

export function denialMessage(outcome: ParticipationDenial["outcome"]): string {
  return outcome === "not_participant"
    ? "このSessionの参加者ではありません。"
    : "この操作の受付は終了しました。";
}

export function readSessionId(customId: ParsedCustomId): number {
  return Number(customId.id);
}
