import {
  type AnySelectMenuInteraction,
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Interaction,
  MessageFlags,
  type ModalSubmitInteraction,
  type RepliableInteraction,
} from "discord.js";
import { type AccessLevel, COMMAND_ACCESS, type CommandPath } from "./commands.js";
import { decodeCustomId, type ParsedCustomId } from "./customId.js";

export type CommandHandler = (interaction: ChatInputCommandInteraction) => Promise<void>;
export type AutocompleteHandler = (interaction: AutocompleteInteraction) => Promise<void>;
export type ComponentHandler<I> = (interaction: I, customId: ParsedCustomId) => Promise<void>;

interface ComponentRoute<I> {
  access: AccessLevel;
  handler: ComponentHandler<I>;
}

export interface InteractionRouterOptions {
  staffRoleId: string;
  onError: (context: string, error: unknown) => Promise<void>;
}

/**
 * Routes interactions by command name or by the `<domain>:<action>` prefix of their customId.
 * It keeps no per-message state, so components on old messages keep working after a restart.
 */
export class InteractionRouter {
  private readonly commands = new Map<string, CommandHandler>();
  private readonly autocompletes = new Map<string, AutocompleteHandler>();
  private readonly buttons = new Map<string, ComponentRoute<ButtonInteraction>>();
  private readonly selectMenus = new Map<string, ComponentRoute<AnySelectMenuInteraction>>();
  private readonly modals = new Map<string, ComponentRoute<ModalSubmitInteraction>>();

  private readonly inFlight = new Set<Promise<void>>();
  private stopped = false;

  constructor(private readonly options: InteractionRouterOptions) {}

  command(path: CommandPath, handler: CommandHandler): this {
    this.commands.set(path, handler);
    return this;
  }

  /** Suggests values while someone types an option of the command. */
  autocomplete(path: CommandPath, handler: AutocompleteHandler): this {
    this.autocompletes.set(path, handler);
    return this;
  }

  button(prefix: string, access: AccessLevel, handler: ComponentHandler<ButtonInteraction>): this {
    this.buttons.set(prefix, { access, handler });
    return this;
  }

  selectMenu(
    prefix: string,
    access: AccessLevel,
    handler: ComponentHandler<AnySelectMenuInteraction>,
  ): this {
    this.selectMenus.set(prefix, { access, handler });
    return this;
  }

  modal(
    prefix: string,
    access: AccessLevel,
    handler: ComponentHandler<ModalSubmitInteraction>,
  ): this {
    this.modals.set(prefix, { access, handler });
    return this;
  }

  /** Never rejects: failures go to `onError` and to the user as an ephemeral message. */
  async handle(interaction: Interaction): Promise<void> {
    if (this.stopped) {
      return;
    }
    const running = this.route(interaction);
    this.inFlight.add(running);
    try {
      await running;
    } finally {
      this.inFlight.delete(running);
    }
  }

  /** Ignores new interactions from now on. Resolves once the running ones have finished. */
  async stop(): Promise<void> {
    this.stopped = true;
    await Promise.allSettled(this.inFlight);
  }

  private async route(interaction: Interaction): Promise<void> {
    if (interaction.isChatInputCommand()) {
      const path = commandPath(interaction);
      const access = path in COMMAND_ACCESS ? COMMAND_ACCESS[path as CommandPath] : "everyone";
      const handler = this.commands.get(path);
      await this.dispatch(interaction, `/${path}`, access, handler && (() => handler(interaction)));
    } else if (interaction.isButton()) {
      await this.dispatchComponent(interaction, this.buttons);
    } else if (interaction.isAnySelectMenu()) {
      await this.dispatchComponent(interaction, this.selectMenus);
    } else if (interaction.isModalSubmit()) {
      await this.dispatchComponent(interaction, this.modals);
    } else if (interaction.isAutocomplete()) {
      await this.suggest(interaction);
    }
  }

  /** Discord accepts only suggestions here, so a failure cannot be explained to the user. */
  private async suggest(interaction: AutocompleteInteraction): Promise<void> {
    const path = commandPath(interaction);
    try {
      await this.autocompletes.get(path)?.(interaction);
    } catch (error) {
      await this.options.onError(`/${path} autocomplete`, error);
    }
  }

  private async dispatchComponent<I extends RepliableInteraction & { customId: string }>(
    interaction: I,
    routes: ReadonlyMap<string, ComponentRoute<I>>,
  ): Promise<void> {
    const customId = decodeCustomId(interaction.customId);
    const route = customId && routes.get(`${customId.domain}:${customId.action}`);
    await this.dispatch(
      interaction,
      interaction.customId,
      route?.access ?? "everyone",
      customId && route ? () => route.handler(interaction, customId) : undefined,
    );
  }

  private async dispatch(
    interaction: RepliableInteraction,
    context: string,
    access: AccessLevel,
    run: (() => Promise<void>) | undefined,
  ): Promise<void> {
    try {
      if (access === "staff" && !this.isStaff(interaction)) {
        await respondEphemeral(interaction, "この操作はStaffのみ実行できます。");
      } else if (run === undefined) {
        await respondEphemeral(interaction, "この機能はまだ利用できません。");
      } else {
        await run();
      }
    } catch (error) {
      await this.options.onError(context, error);
      await respondEphemeral(
        interaction,
        "エラーが発生しました。時間をおいて再度お試しください。",
      ).catch(() => {
        // The interaction token may have expired; the original error is already reported.
      });
    }
  }

  private isStaff(interaction: RepliableInteraction): boolean {
    const roles = interaction.member?.roles;
    if (roles === undefined) {
      return false;
    }
    // discord.js passes raw role IDs when the server is not in its cache.
    return Array.isArray(roles)
      ? roles.includes(this.options.staffRoleId)
      : roles.cache.has(this.options.staffRoleId);
  }
}

function commandPath(interaction: ChatInputCommandInteraction | AutocompleteInteraction): string {
  const subcommand = interaction.options.getSubcommand(false);
  return [interaction.commandName, subcommand].filter(Boolean).join(" ");
}

/** Answers only the caller, whether or not the interaction was already deferred or answered. */
export async function respondEphemeral(
  interaction: RepliableInteraction,
  content: string,
): Promise<void> {
  const message = { content, flags: MessageFlags.Ephemeral } as const;
  if (interaction.deferred || interaction.replied) {
    await interaction.followUp(message);
  } else {
    await interaction.reply(message);
  }
}
