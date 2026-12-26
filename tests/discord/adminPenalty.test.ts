import { type ChatInputCommandInteraction, MessageFlags } from "discord.js";
import { describe, expect, it } from "vitest";
import type { PenaltyOverride, SetPenaltyLevelResult } from "../../src/app/index.js";
import { createAdminPenaltyHandler } from "../../src/discord/index.js";

async function run(result: SetPenaltyLevelResult) {
  const replies: { content?: string; flags?: unknown }[] = [];
  const overrides: PenaltyOverride[] = [];
  const strings: Record<string, string> = { target_id: "P0001" };
  const interaction = {
    user: { id: "staff" },
    options: {
      getString: (name: string) => strings[name] ?? null,
      getInteger: () => 3,
    },
    reply: async (reply: (typeof replies)[number]) => void replies.push(reply),
  };
  await createAdminPenaltyHandler((override) => {
    overrides.push(override);
    return result;
  })(interaction as unknown as ChatInputCommandInteraction);
  return { replies, overrides };
}

describe("admin_penalty_command", () => {
  it("passes_the_input_on_and_shows_the_new_restriction_only_to_staff", async () => {
    const { replies, overrides } = await run({
      outcome: "updated",
      playerId: "P0001",
      level: 3,
      restrictedUntil: 1_800_000_000_000,
    });

    expect(overrides).toEqual([
      { targetId: "P0001", level: 3, reason: null, staffDiscordId: "staff" },
    ]);
    expect(replies).toHaveLength(1);
    expect(replies[0]?.flags).toBe(MessageFlags.Ephemeral);
    expect(replies[0]?.content).toMatch(/P0001.*3.*<t:1800000000:f>/s);
  });

  it("explains_the_player_id_format_when_the_target_is_not_found", async () => {
    const { replies } = await run({ outcome: "player_not_found" });
    expect(replies[0]?.content).toMatch(/見つかりません.*P0001/s);
  });
});
