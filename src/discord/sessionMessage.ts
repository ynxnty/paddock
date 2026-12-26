import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  type MessageActionRowComponentBuilder,
  StringSelectMenuBuilder,
} from "discord.js";
import type { MmrChange, PanelCourse, SessionView, SessionViewParticipant } from "../app/index.js";
import {
  type CancellationReason,
  formatPlayerId,
  HOST_ONLY_FINISH_MS,
  isBeforeRace,
  MINUTE_MS,
  QUEUE_COOLDOWN_MS,
  type VoteTally,
} from "../domain/index.js";
import { encodeCustomId } from "./customId.js";
import { formatCourses } from "./panels.js";

const SESSION_COLOR = 0x1f6feb;

const CANCELLATION_TEXTS: Record<CancellationReason, string> = {
  ready_check_timeout: `時間内に全員の参加が確定しなかったため、中止しました。確定済みのPlayerはMatch Queueの先頭に戻りました。未確定のPlayerは${QUEUE_COOLDOWN_MS / MINUTE_MS}分間参加できません。`,
  majority_vote: "過半数が中止に同意したため、このSessionを中止しました。",
  no_host: "Hostを引き受けるPlayerがいないため、このSessionを中止しました。",
  room_timeout: "時間内にルームIDが入力されなかったため、このSessionを中止しました。",
  voided: "Staffの判断により、このSessionは無効になりました。MMRとPenalty Levelは変わりません。",
};

const DISPUTE_HINT =
  "ロビーの破綻や順位の食い違いを参加者だけで解決できない場合は、「異議申し立て」からStaffに確認を依頼してください。";

type Row = ActionRowBuilder<MessageActionRowComponentBuilder>;

export interface SessionMessage {
  content: string;
  allowedMentions: { users: string[] };
  embeds: EmbedBuilder[];
  components: Row[];
}

/** The one message in a Session's thread, edited or posted again as the Session moves on. */
export function renderSessionMessage(view: SessionView): SessionMessage {
  const userIds = view.participants.map((participant) => participant.discordUserId);
  const embed = new EmbedBuilder()
    .setColor(SESSION_COLOR)
    .setTitle(`Session #${view.sessionId}`)
    .setDescription(describe(view))
    .addFields(courseField(view));
  if (view.roomId !== null) {
    embed.addFields({ name: "ルームID", value: `\`${formatRoomId(view.roomId)}\`` });
  }
  embed.addFields({ name: hasResults(view) ? "結果" : "参加者", value: formatParticipants(view) });
  if (view.state === "SUBMITTING") {
    embed.addFields({ name: "提出状況", value: formatProgress(view) });
  }
  if (view.state === "SUBMITTING" || view.state === "DISPUTED") {
    // Next to the table, because Players and Staff have to compare the two before they settle it.
    embed.setImage(view.submission.latestProofUrl);
  }
  return {
    content: userIds.map(mention).join(" "),
    allowedMentions: { users: userIds },
    embeds: [embed],
    components: controls(view),
  };
}

function describe(view: SessionView): string {
  const deadline = view.expiresAt === null ? "" : `${relativeTime(view.expiresAt)} までに`;
  const host = `Hostの ${view.hostDiscordId === null ? "Player" : mention(view.hostDiscordId)}`;
  switch (view.state) {
    case "READY_CHECK":
      return `${deadline}「参加確定」を押してください。全員が確定するとHostとコースを決めます。`;
    case "HOST_VOTE":
      return `${deadline}走りたいコースに投票してください（変更できます）。同票の場合は抽選です。\n${host} は、引き受けられない場合に「Hostを辞退」を押してください。`;
    case "ROOM_SETUP":
      return `コースが決まりました。${host} は${deadline}GT7で非公開ロビーを作成し、「ルームIDを入力」から16桁のルームIDを共有してください。`;
    case "RACING":
      return `ルームIDを使って入室し、レースを始めてください。\nレースが終わったら、${host} が「レース終了・結果提出へ」を押してください。ルームIDの発行から${HOST_ONLY_FINISH_MS / MINUTE_MS}分後以降は、Host以外の過半数でも進められます。\n${DISPUTE_HINT}`;
    case "SUBMITTING":
      return [
        `レースが終了しました。${deadline}結果を確定してください。`,
        "1. 自分の順位を選ぶ（変更できます）。",
        "2. `/session proof` で最終リザルト画面の画像を1枚以上提出する。",
        "3. 全員分がそろったら、内容を確認して「結果を承認」を押す。順位かDNFが変わると、承認は全員分やり直しです。",
        `切断や無応答のPlayerは「DNFにする」から選んでください。${host} が選ぶとすぐに、ほかの参加者は過半数の投票で反映されます。本人が順位を選び直すと解除されます。`,
        DISPUTE_HINT,
      ].join("\n");
    case "DISPUTED":
      return "Staffが確認しています。対応が終わるまでお待ちください。順位、DNF、承認は変更できませんが、`/session proof` での画像の提出は受け付けます。このスレッドは、Staffの対応が終わるまで削除されません。";
    case "COMPLETED": {
      const deletion = view.expiresAt === null ? "" : `${relativeTime(view.expiresAt)} に`;
      return `結果が確定しました。このスレッドは${deletion}削除されます。`;
    }
    case "CANCELLED":
      return `${CANCELLATION_TEXTS[view.cancellation ?? "voided"]}\nこのスレッドはまもなく削除されます。`;
  }
}

function courseField(view: SessionView): { name: string; value: string } {
  if (view.selectedCourse !== null) {
    return { name: "コース", value: formatCourse(view.selectedCourse) };
  }
  if (view.state !== "HOST_VOTE") {
    return { name: "投票対象のコース", value: formatCourses(view.courses) };
  }
  const lines = view.courses.map((course) => {
    const votes = view.participants.filter((entry) => entry.votedCourseId === course.id).length;
    return `・${formatCourse(course)}: ${votes}票`;
  });
  return { name: "投票対象のコース", value: lines.join("\n") };
}

export function formatCourse({ name, laps }: PanelCourse): string {
  return `${name}（${laps}周）`;
}

/** In groups of four, which are easier to type on a console. */
function formatRoomId(roomId: string): string {
  return roomId.replace(/\d{4}(?=\d)/g, "$& ");
}

function hasResults({ state }: SessionView): boolean {
  return state === "SUBMITTING" || state === "DISPUTED" || state === "COMPLETED";
}

function formatParticipants(view: SessionView): string {
  if (hasResults(view)) {
    return view.participants
      .toSorted((a, b) => displayOrder(a) - displayOrder(b))
      .map((entry) => formatResult(view, entry))
      .join("\n");
  }
  return view.participants
    .map(
      (entry) =>
        `${participantIcon(view, entry)} ${mention(entry.discordUserId)}${hostNote(view, entry)}`,
    )
    .join("\n");
}

/** Finishers by rank, then those without a result, then DNFs. */
function displayOrder({ declaredRank, isDnf }: SessionViewParticipant): number {
  return isDnf ? Number.MAX_SAFE_INTEGER : (declaredRank ?? Number.MAX_SAFE_INTEGER - 1);
}

function formatResult(view: SessionView, entry: SessionViewParticipant): string {
  const { declaredRank, isDnf, dnfVotes, approved, mmr } = entry;
  const result = isDnf ? "DNF" : declaredRank === null ? "未入力" : `${declaredRank}位`;
  // Staff have to type these to finalize the Session.
  const id = view.state === "DISPUTED" ? ` ${formatPlayerId(entry.playerId)}` : "";
  const line = `**${result}**${id} ${mention(entry.discordUserId)}`;
  if (mmr !== null) {
    return `${line} ${formatMmrChange(mmr)}`;
  }
  const notes = [
    entry.discordUserId === view.hostDiscordId ? " 👑" : "",
    approved ? " ✅" : "",
    dnfVotes.count > 0 && !isDnf ? `（DNF票 ${dnfVotes.count} / ${dnfVotes.needed}）` : "",
  ];
  return line + notes.join("");
}

export function formatMmrChange({ before, after }: MmrChange): string {
  const change = after - before;
  return `${before} → ${after}（${change < 0 ? "" : "+"}${change}）`;
}

function formatProgress({ submission, participants }: SessionView): string {
  const { proofCount, duplicateRanks, missingRanks, isApprovable, approval } = submission;
  const undeclaredCount = submission.undeclaredPlayerIds.length;
  const lines: string[] = [];
  if (undeclaredCount > 0) {
    lines.push(`⚠️ 順位が未入力: ${undeclaredCount}人`);
  }
  if (duplicateRanks.length > 0) {
    lines.push(`⚠️ 順位が重複: ${formatRanks(duplicateRanks)}`);
  }
  // While ranks are still coming in, a gap is nothing to act on.
  if (undeclaredCount === 0 && missingRanks.length > 0) {
    lines.push(`⚠️ 該当者がいない順位: ${formatRanks(missingRanks)}`);
  }
  if (participants.filter((entry) => !entry.isDnf).length < approval.needed) {
    lines.push(`⚠️ 完走者が${approval.needed}人未満（このままではStaffの確認が必要です）`);
  }
  lines.push(proofCount === 0 ? "⚠️ Result Proofが未提出" : `Result Proof: ${proofCount}枚`);
  lines.push(
    isApprovable
      ? `承認: ${approval.count} / ${approval.needed}（DNFのPlayerは承認できません）`
      : "承認: 上の⚠️がなくなると受け付けます",
  );
  return lines.join("\n");
}

function formatRanks(ranks: number[]): string {
  return ranks.map((rank) => `${rank}位`).join("、");
}

function participantIcon({ state }: SessionView, entry: SessionViewParticipant): string {
  if (state === "HOST_VOTE") {
    return entry.votedCourseId === null ? "⬜" : "✅";
  }
  return entry.ready ? "✅" : "⬜";
}

function hostNote(view: SessionView, entry: SessionViewParticipant): string {
  if (entry.discordUserId === view.hostDiscordId) {
    return " 👑 Host";
  }
  if (!isBeforeRace(view.state)) {
    return "";
  }
  if (entry.hostVolunteered) {
    return "（Hostに立候補）";
  }
  return entry.hostDeclined ? "（Host対象外）" : "";
}

function controls(view: SessionView): Row[] {
  const { sessionId, support } = view;
  const tally = ({ count, needed }: VoteTally) => (count === 0 ? "" : `（${count} / ${needed}）`);
  const button = (action: string, label: string, style: ButtonStyle) =>
    new ButtonBuilder()
      .setCustomId(sessionCustomId(action, sessionId))
      .setLabel(label)
      .setStyle(style);
  const disputeButton = () => button("dispute", "異議申し立て", ButtonStyle.Danger);
  const beforeRace = () =>
    row(
      button("host_decline", "Hostを辞退", ButtonStyle.Secondary),
      button("host_volunteer", "Hostに立候補", ButtonStyle.Secondary),
      button("host_change", `Hostの変更を要求${tally(support.hostChange)}`, ButtonStyle.Secondary),
      button("cancel_vote", `中止に同意${tally(support.cancel)}`, ButtonStyle.Danger),
    );
  switch (view.state) {
    case "READY_CHECK":
      return [row(button("ready", "参加確定", ButtonStyle.Success))];
    case "HOST_VOTE":
      return [row(courseMenu(view)), beforeRace()];
    case "ROOM_SETUP":
      return [row(button("room_modal", "ルームIDを入力", ButtonStyle.Primary)), beforeRace()];
    case "RACING":
      return [
        row(
          button(
            "finish_race",
            `レース終了・結果提出へ${tally(support.finish)}`,
            ButtonStyle.Primary,
          ),
          button("room_modal", "ルームIDを修正", ButtonStyle.Secondary),
          disputeButton(),
        ),
      ];
    case "SUBMITTING":
      return [
        row(rankMenu(view)),
        // A reopened Session may have nobody left to mark, and Discord rejects an empty menu.
        ...(view.participants.every((entry) => entry.isDnf) ? [] : [row(dnfMenu(view))]),
        row(
          button(
            "approve",
            `結果を承認${tally(view.submission.approval)}`,
            ButtonStyle.Success,
          ).setDisabled(!view.submission.isApprovable),
          disputeButton(),
        ),
      ];
    default:
      return [];
  }
}

function rankMenu({ sessionId, participants }: SessionView): StringSelectMenuBuilder {
  return new StringSelectMenuBuilder()
    .setCustomId(sessionCustomId("rank", sessionId))
    .setPlaceholder("自分の順位を選ぶ")
    .addOptions(
      participants.map((_, index) => ({ label: `${index + 1}位`, value: String(index + 1) })),
    );
}

function dnfMenu({ sessionId, participants }: SessionView): StringSelectMenuBuilder {
  return new StringSelectMenuBuilder()
    .setCustomId(sessionCustomId("dnf_proxy", sessionId))
    .setPlaceholder("DNFにするPlayerを選ぶ")
    .addOptions(
      participants
        .filter((entry) => !entry.isDnf)
        .map(({ playerId, ign }) => ({
          label: ign,
          description: formatPlayerId(playerId),
          value: String(playerId),
        })),
    );
}

function courseMenu({ sessionId, courses }: SessionView): StringSelectMenuBuilder {
  return new StringSelectMenuBuilder()
    .setCustomId(sessionCustomId("vote", sessionId))
    .setPlaceholder("コースに投票")
    .addOptions(
      courses.map((course) => ({
        label: course.name,
        description: `${course.laps}周`,
        value: course.id,
      })),
    );
}

function row(...components: MessageActionRowComponentBuilder[]): Row {
  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(components);
}

export function sessionCustomId(action: string, sessionId: number): string {
  return encodeCustomId({ domain: "session", action, id: String(sessionId) });
}

export function mention(discordUserId: string): string {
  return `<@${discordUserId}>`;
}

function relativeTime(timestamp: number): string {
  return `<t:${Math.floor(timestamp / 1000)}:R>`;
}
