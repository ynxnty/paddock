import {
  InteractionContextType,
  type REST,
  type RESTPostAPIChatInputApplicationCommandsJSONBody,
  Routes,
  SlashCommandBuilder,
} from "discord.js";
import type { EnvConfig } from "../config/index.js";
import {
  DISPUTE_RESOLUTIONS,
  type DisputeResolution,
  IGN_MAX_LENGTH,
  REPORT_CATEGORIES,
  type ReportCategory,
} from "../domain/index.js";

/** Keeps notices that quote the reason below the 2000-character limit of a message. */
export const REASON_MAX_LENGTH = 1000;

/** Fits the Player IDs of a full Session, and keeps replies that quote them within the limit. */
const RANKS_MAX_LENGTH = 500;

export type AccessLevel = "everyone" | "staff";

/** Every slash command, as `<command>` or `<command> <subcommand>`, with who may run it. */
export const COMMAND_ACCESS = {
  register: "everyone",
  "profile ign": "everyone",
  status: "everyone",
  "session history": "everyone",
  "session proof": "everyone",
  "ta submit": "everyone",
  "report submit": "everyone",
  "admin setup": "staff",
  "admin rotation": "staff",
  "admin session-resolve": "staff",
  "admin penalty": "staff",
  "admin ta-revoke": "staff",
} as const satisfies Record<string, AccessLevel>;

export type CommandPath = keyof typeof COMMAND_ACCESS;

export const REPORT_CATEGORY_LABELS: Record<ReportCategory, string> = {
  malicious: "悪質妨害",
  unclean: "意図しない不注意接触",
};

const DISPUTE_RESOLUTION_LABELS: Record<DisputeResolution, string> = {
  finalize: "確定",
  reopen: "差し戻し",
  void: "無効化",
};

export function buildCommandPayloads(): RESTPostAPIChatInputApplicationCommandsJSONBody[] {
  const commands = [
    new SlashCommandBuilder()
      .setName("register")
      .setDescription("IGNを登録し、Player IDを発行します")
      .addStringOption((option) =>
        option
          .setName("ign")
          .setDescription("GT7での表示名")
          .setMinLength(1)
          .setMaxLength(IGN_MAX_LENGTH)
          .setRequired(true),
      ),
    new SlashCommandBuilder()
      .setName("profile")
      .setDescription("自分のプロフィールを変更します")
      .addSubcommand((sub) =>
        sub
          .setName("ign")
          .setDescription("IGNを変更します")
          .addStringOption((option) =>
            option
              .setName("ign")
              .setDescription("新しいGT7での表示名")
              .setMinLength(1)
              .setMaxLength(IGN_MAX_LENGTH)
              .setRequired(true),
          ),
      ),
    new SlashCommandBuilder()
      .setName("status")
      .setDescription("Playerの戦績を表示します")
      .addUserOption((option) =>
        option.setName("user").setDescription("対象のPlayer（省略時は自分）"),
      ),
    new SlashCommandBuilder()
      .setName("session")
      .setDescription("Sessionの履歴表示とリザルト提出")
      .addSubcommand((sub) =>
        sub
          .setName("history")
          .setDescription("直近5件の完了済みSessionを表示します")
          .addUserOption((option) =>
            option.setName("user").setDescription("対象のPlayer（省略時は自分）"),
          ),
      )
      .addSubcommand((sub) =>
        sub
          .setName("proof")
          .setDescription("最終リザルト画面のスクリーンショットを提出します")
          .addAttachmentOption((option) =>
            option.setName("image").setDescription("リザルト画像").setRequired(true),
          ),
      ),
    new SlashCommandBuilder()
      .setName("ta")
      .setDescription("タイムアタック")
      .addSubcommand((sub) =>
        sub
          .setName("submit")
          .setDescription("Time Attack RecordをStaffの承認へ提出します")
          .addStringOption((option) =>
            option
              .setName("course")
              .setDescription("対象コース（候補から選択）")
              .setAutocomplete(true)
              .setRequired(true),
          )
          .addStringOption((option) =>
            option.setName("time").setDescription("タイム（例: 1:54.321）").setRequired(true),
          )
          .addStringOption((option) =>
            option.setName("video_url").setDescription("YouTubeの動画URL").setRequired(true),
          ),
      ),
    new SlashCommandBuilder()
      .setName("report")
      .setDescription("Session内の違反の通報")
      .addSubcommand((sub) =>
        sub
          .setName("submit")
          .setDescription("完了から48時間以内のSessionでの違反を通報します")
          .addIntegerOption((option) =>
            option
              .setName("session_id")
              .setDescription("対象のSession ID")
              .setMinValue(1)
              .setRequired(true),
          )
          .addStringOption((option) =>
            option
              .setName("target_id")
              .setDescription("対象のPlayer ID（例: P0001）")
              .setRequired(true),
          )
          .addStringOption((option) =>
            option
              .setName("category")
              .setDescription("違反の種類")
              .setRequired(true)
              .addChoices(
                REPORT_CATEGORIES.map((value) => ({ name: REPORT_CATEGORY_LABELS[value], value })),
              ),
          )
          .addStringOption((option) =>
            option.setName("video_url").setDescription("証拠動画のURL").setRequired(true),
          ),
      ),
    new SlashCommandBuilder()
      .setName("admin")
      .setDescription("Staff専用の運営コマンド")
      .addSubcommand((sub) =>
        sub.setName("setup").setDescription("常設パネルを設置または再生成します"),
      )
      .addSubcommand((sub) =>
        sub
          .setName("rotation")
          .setDescription("Map Rotationを確認または再抽選します")
          .addStringOption((option) =>
            option
              .setName("action")
              .setDescription("操作")
              .setRequired(true)
              .addChoices(
                { name: "確認 (view)", value: "view" },
                { name: "再抽選 (reroll)", value: "reroll" },
              ),
          ),
      )
      .addSubcommand((sub) =>
        sub
          .setName("session-resolve")
          .setDescription("DISPUTED中のSessionを解決します")
          .addIntegerOption((option) =>
            option
              .setName("session_id")
              .setDescription("対象のSession ID")
              .setMinValue(1)
              .setRequired(true),
          )
          .addStringOption((option) =>
            option
              .setName("action")
              .setDescription("解決方法")
              .setRequired(true)
              .addChoices(
                DISPUTE_RESOLUTIONS.map((value) => ({
                  name: `${DISPUTE_RESOLUTION_LABELS[value]} (${value})`,
                  value,
                })),
              ),
          )
          .addStringOption((option) =>
            option
              .setName("ranks")
              .setDescription(
                "finalizeの確定順位。1位からPlayer IDを並べる（例: P0003 P0001 DNF P0002）",
              )
              .setMaxLength(RANKS_MAX_LENGTH),
          ),
      )
      .addSubcommand((sub) =>
        sub
          .setName("penalty")
          .setDescription("Penalty Levelを手動で設定します")
          .addStringOption((option) =>
            option
              .setName("target_id")
              .setDescription("対象のPlayer ID（例: P0001）")
              .setRequired(true),
          )
          .addIntegerOption((option) =>
            option
              .setName("level")
              .setDescription("設定するPenalty Level（0〜5）")
              .setMinValue(0)
              .setMaxValue(5)
              .setRequired(true),
          )
          .addStringOption((option) =>
            option
              .setName("reason")
              .setDescription("理由（対象のPlayerにも通知されます）")
              .setMaxLength(REASON_MAX_LENGTH),
          ),
      )
      .addSubcommand((sub) =>
        sub
          .setName("ta-revoke")
          .setDescription("承認済みのTime Attack Recordを取り消します")
          .addIntegerOption((option) =>
            option
              .setName("record_id")
              .setDescription("対象のTime Attack Record ID")
              .setMinValue(1)
              .setRequired(true),
          )
          .addStringOption((option) =>
            option
              .setName("reason")
              .setDescription("理由（提出者にも通知されます）")
              .setMaxLength(REASON_MAX_LENGTH),
          ),
      ),
  ];
  return commands.map((command) => command.setContexts(InteractionContextType.Guild).toJSON());
}

/** Replaces the server's command list, so removed or changed commands need no cleanup. */
export async function registerCommands(rest: REST, env: EnvConfig): Promise<void> {
  await rest.put(Routes.applicationGuildCommands(env.DISCORD_CLIENT_ID, env.DISCORD_GUILD_ID), {
    body: buildCommandPayloads(),
  });
}
