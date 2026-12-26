import { ApplicationCommandOptionType } from "discord.js";
import { describe, expect, it } from "vitest";
import { buildCommandPayloads } from "../../src/discord/index.js";

describe("slash_command_definitions", () => {
  it("registers_all_twelve_commands_from_the_spec", () => {
    const paths = buildCommandPayloads().flatMap((command) => {
      const subcommands = (command.options ?? []).filter(
        (option) => option.type === ApplicationCommandOptionType.Subcommand,
      );
      return subcommands.length === 0
        ? [command.name]
        : subcommands.map((subcommand) => `${command.name} ${subcommand.name}`);
    });
    expect(paths.sort()).toEqual([
      "admin penalty",
      "admin rotation",
      "admin session-resolve",
      "admin setup",
      "admin ta-revoke",
      "profile ign",
      "register",
      "report submit",
      "session history",
      "session proof",
      "status",
      "ta submit",
    ]);
  });
});
