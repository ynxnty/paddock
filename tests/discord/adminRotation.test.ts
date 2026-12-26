import { type ChatInputCommandInteraction, type EmbedBuilder, MessageFlags } from "discord.js";
import { describe, expect, it } from "vitest";
import { createAdminRotationHandler } from "../../src/discord/index.js";

const REPORT = {
  current: [{ id: "鈴鹿サーキット", name: "鈴鹿サーキット", laps: 10 }],
  next: [{ id: "モンツァ・サーキット", name: "モンツァ・サーキット", laps: 11 }],
  panelUpdated: true,
};

async function runCommand(action: string, panelUpdated = true) {
  const actions: string[] = [];
  const deferrals: unknown[] = [];
  const replies: { content: string; embeds: EmbedBuilder[] }[] = [];
  const interaction = {
    options: { getString: () => action },
    deferReply: async (options: unknown) => void deferrals.push(options),
    editReply: async (reply: (typeof replies)[number]) => void replies.push(reply),
  };
  const handler = createAdminRotationHandler(async (requested) => {
    actions.push(requested);
    return { ...REPORT, panelUpdated };
  });
  await handler(interaction as unknown as ChatInputCommandInteraction);
  return { actions, deferrals, reply: replies[0] };
}

describe("admin_rotation_command", () => {
  it("shows_both_weeks_only_to_the_staff_member_for_view_and_reroll", async () => {
    for (const action of ["view", "reroll"]) {
      const { actions, deferrals, reply } = await runCommand(action);
      expect(actions).toEqual([action]);
      expect(deferrals).toEqual([{ flags: MessageFlags.Ephemeral }]);
      expect(reply?.embeds[0]?.toJSON().fields?.map((field) => field.value)).toEqual([
        "・鈴鹿サーキット（10周）",
        "・モンツァ・サーキット（11周）",
      ]);
      expect(reply?.content.includes("再抽選しました")).toBe(action === "reroll");
    }
  });

  it("warns_when_the_rotation_panel_could_not_be_updated", async () => {
    expect((await runCommand("view", true)).reply?.content).not.toContain("⚠️");
    expect((await runCommand("view", false)).reply?.content).toContain("⚠️");
  });
});
