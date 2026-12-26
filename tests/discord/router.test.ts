import type { Interaction } from "discord.js";
import { beforeEach, describe, expect, it } from "vitest";
import { InteractionRouter } from "../../src/discord/index.js";

const STAFF_ROLE = "100000000000000011";

type Kind = "command" | "button" | "select" | "modal" | "autocomplete";

/** The subset of a discord.js interaction the router relies on, recording what the user sees. */
function fakeInteraction(kind: Kind, target: string, roles: string[] = []) {
  const [commandName, subcommand] = target.split(" ");
  const replies: { content: string; flags?: unknown }[] = [];
  const interaction = {
    replied: false,
    deferred: false,
    commandName,
    customId: target,
    member: { roles },
    options: { getSubcommand: () => subcommand ?? null },
    isRepliable: () => true,
    isChatInputCommand: () => kind === "command",
    isButton: () => kind === "button",
    isAnySelectMenu: () => kind === "select",
    isModalSubmit: () => kind === "modal",
    isAutocomplete: () => kind === "autocomplete",
    reply: async (message: { content: string }) => {
      if (interaction.replied || interaction.deferred) {
        throw new Error("InteractionAlreadyReplied");
      }
      interaction.replied = true;
      replies.push(message);
    },
    followUp: async (message: { content: string }) => {
      replies.push(message);
    },
  };
  return { interaction: interaction as unknown as Interaction, raw: interaction, replies };
}

describe("interaction_router", () => {
  let router: InteractionRouter;
  let calls: string[];
  let errors: string[];

  beforeEach(() => {
    calls = [];
    errors = [];
    router = new InteractionRouter({
      staffRoleId: STAFF_ROLE,
      onError: async (context, error) => {
        errors.push(`${context}: ${(error as Error).message}`);
      },
    });
  });

  it("dispatches_each_interaction_kind_by_command_or_custom_id", async () => {
    router
      .command("session history", async () => void calls.push("history"))
      .command("register", async () => void calls.push("register"))
      .button("session:ready", "everyone", async (_i, id) => void calls.push(`button ${id.id}`))
      .selectMenu("session:rank", "everyone", async (_i, id) => void calls.push(`select ${id.id}`))
      .modal("session:room_modal", "everyone", async (_i, id) => void calls.push(`modal ${id.id}`));

    await router.handle(fakeInteraction("command", "session history").interaction);
    await router.handle(fakeInteraction("command", "register").interaction);
    await router.handle(fakeInteraction("button", "session:ready:7").interaction);
    await router.handle(fakeInteraction("select", "session:rank:8").interaction);
    await router.handle(fakeInteraction("modal", "session:room_modal:9").interaction);

    expect(calls).toEqual(["history", "register", "button 7", "select 8", "modal 9"]);
  });

  it("suggests_option_values_and_reports_a_failure_without_replying", async () => {
    router
      .autocomplete("ta submit", async () => void calls.push("suggest"))
      .autocomplete("register", async () => {
        throw new Error("boom");
      });

    await router.handle(fakeInteraction("autocomplete", "ta submit").interaction);
    const failed = fakeInteraction("autocomplete", "register");
    await router.handle(failed.interaction);

    expect(calls).toEqual(["suggest"]);
    expect(errors).toEqual(["/register autocomplete: boom"]);
    expect(failed.replies).toEqual([]);
  });

  it("rejects_non_staff_from_admin_commands_and_staff_components", async () => {
    router
      .command("admin setup", async () => void calls.push("setup"))
      .button("ta:approve", "staff", async () => void calls.push("approve"));

    for (const [kind, target] of [
      ["command", "admin setup"],
      ["button", "ta:approve:1"],
    ] as const) {
      const denied = fakeInteraction(kind, target, ["100000000000000099"]);
      await router.handle(denied.interaction);
      expect(denied.replies[0]?.content).toContain("Staff");
    }
    expect(calls).toEqual([]);

    await router.handle(fakeInteraction("command", "admin setup", [STAFF_ROLE]).interaction);
    await router.handle(fakeInteraction("button", "ta:approve:1", [STAFF_ROLE]).interaction);
    expect(calls).toEqual(["setup", "approve"]);
  });

  it("answers_interactions_without_a_handler", async () => {
    for (const [kind, target] of [
      ["command", "status"],
      ["button", "queue:join"],
      ["button", "malformed"],
    ] as const) {
      const unhandled = fakeInteraction(kind, target);
      await router.handle(unhandled.interaction);
      expect(unhandled.replies).toHaveLength(1);
    }
    expect(errors).toEqual([]);
  });

  it("reports_handler_errors_and_tells_the_user_even_after_a_deferred_reply", async () => {
    router
      .command("register", async () => {
        throw new Error("early");
      })
      .button("queue:join", "everyone", async (interaction) => {
        (interaction as unknown as { deferred: boolean }).deferred = true;
        throw new Error("late");
      });
    const early = fakeInteraction("command", "register");
    const late = fakeInteraction("button", "queue:join");

    await router.handle(early.interaction);
    await router.handle(late.interaction);

    expect(errors).toEqual(["/register: early", "queue:join: late"]);
    expect(early.replies).toHaveLength(1);
    expect(late.replies).toHaveLength(1);
  });

  it("finishes_running_interactions_and_ignores_new_ones_when_stopped", async () => {
    let release = () => {};
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    router
      .command("register", async () => {
        await blocked;
        calls.push("register");
      })
      .button("session:ready", "everyone", async () => void calls.push("ready"));

    void router.handle(fakeInteraction("command", "register").interaction);
    const stopped = router.stop().then(() => calls.push("stopped"));
    await router.handle(fakeInteraction("button", "session:ready:7").interaction);
    release();
    await stopped;

    expect(calls).toEqual(["register", "stopped"]);
  });
});
