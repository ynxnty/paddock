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
import { renderTaReview } from "./timeAttack.js";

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

  /**
   * The member each Record Holder role was last given to. discord.js lists them in `role.members`
   * only after a gateway event, which may arrive later than the next sync.
   */
  const lastHolders = new Map<string, string>();

  return {
    async deleteThread(threadId) {
      await ignoreApiError(RESTJSONErrorCodes.UnknownChannel, async () => {
        const channel = await client.channels.fetch(threadId);
        if (channel?.isThread()) {
          await channel.delete("Paddock session cleanup");
        }
      });
    },
    async syncRecordHolderRole(roleId, holderDiscordId) {
      const guild = await client.guilds.fetch(env.DISCORD_GUILD_ID);
      if (guild.members.cache.size < guild.memberCount) {
        // role.members only lists cached members.
        await guild.members.fetch();
      }
      const role = await guild.roles.fetch(roleId);
      if (role === null) {
        throw new Error(`Record Holder role ${roleId} does not exist`);
      }
      const formerHolderIds = new Set([...role.members.values()].map((member) => member.id));
      const lastHolder = lastHolders.get(roleId);
      if (lastHolder !== undefined) {
        formerHolderIds.add(lastHolder);
      }
      if (holderDiscordId !== null) {
        formerHolderIds.delete(holderDiscordId);
      }
      for (const memberId of formerHolderIds) {
        await ignoreApiError(RESTJSONErrorCodes.UnknownMember, async () => {
          const member = await guild.members.fetch(memberId);
          await member.roles.remove(roleId);
        });
      }
      if (holderDiscordId !== null) {
        await ignoreApiError(RESTJSONErrorCodes.UnknownMember, async () => {
          const holder = await guild.members.fetch(holderDiscordId);
          await holder.roles.add(roleId);
        });
        lastHolders.set(roleId, holderDiscordId);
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
    async requestTaReview(submission) {
      const channel = await fetchSendableChannel(env.TA_APPROVAL_CHANNEL_ID);
      await channel.send(renderTaReview(submission));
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
