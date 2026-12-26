import {
  Client,
  DiscordAPIError,
  GatewayIntentBits,
  RESTJSONErrorCodes,
  type SendableChannels,
} from "discord.js";
import type { DiscordGateway } from "../app/index.js";
import type { EnvConfig } from "../config/index.js";
import { renderPanel } from "./panels.js";

export function createDiscordClient(): Client {
  return new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
  });
}

export function createDiscordGateway(client: Client, env: EnvConfig): DiscordGateway {
  async function fetchSendableChannel(channelId: string): Promise<SendableChannels> {
    const channel = await client.channels.fetch(channelId);
    if (!channel?.isSendable()) {
      throw new Error(`Channel ${channelId} does not accept messages`);
    }
    return channel;
  }

  return {
    async deleteThread(threadId) {
      await ignoreApiError(RESTJSONErrorCodes.UnknownChannel, async () => {
        const channel = await client.channels.fetch(threadId);
        if (channel?.isThread()) {
          await channel.delete("Paddock session cleanup");
        }
      });
    },
    async syncCourseRecordHolderRole(roleId, newHolderDiscordId, previousHolderDiscordId) {
      const guild = await client.guilds.fetch(env.DISCORD_GUILD_ID);
      if (previousHolderDiscordId && previousHolderDiscordId !== newHolderDiscordId) {
        await ignoreApiError(RESTJSONErrorCodes.UnknownMember, async () => {
          const member = await guild.members.fetch(previousHolderDiscordId);
          await member.roles.remove(roleId);
        });
      }
      if (newHolderDiscordId) {
        await ignoreApiError(RESTJSONErrorCodes.UnknownMember, async () => {
          const member = await guild.members.fetch(newHolderDiscordId);
          await member.roles.add(roleId);
        });
      }
    },
    async notifyUserOrFallback(discordUserId, content) {
      try {
        const user = await client.users.fetch(discordUserId);
        await user.send(content);
      } catch {
        const channel = await fetchSendableChannel(env.NOTIFICATION_CHANNEL_ID);
        await channel.send({
          content: `<@${discordUserId}> ${content}`,
          allowedMentions: { users: [discordUserId] },
        });
      }
    },
    async notifyAdminLog(content) {
      const channel = await fetchSendableChannel(env.ADMIN_LOG_CHANNEL_ID);
      await channel.send({ content, allowedMentions: { parse: [] } });
    },
    async publishPanel(channelId, existingMessageId, view) {
      const channel = await fetchSendableChannel(channelId);
      const message = renderPanel(view);
      if (existingMessageId !== null) {
        // Edit by ID: without the GuildMessages intent, a cached message may already be deleted.
        const edited = await ignoreApiError(RESTJSONErrorCodes.UnknownMessage, () =>
          channel.messages.edit(existingMessageId, message),
        );
        if (edited !== undefined) {
          return existingMessageId;
        }
      }
      const posted = await channel.send(message);
      return posted.id;
    },
  };
}

/** Resolves to undefined when Discord answers with `code`; any other failure is rethrown. */
async function ignoreApiError<T>(code: number, call: () => Promise<T>): Promise<T | undefined> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof DiscordAPIError && error.code === code) {
      return undefined;
    }
    throw error;
  }
}
