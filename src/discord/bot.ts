import { Client, GatewayIntentBits } from "discord.js";
import type { DiscordGateway } from "../app/index.js";
import type { EnvConfig } from "../config/index.js";

export function createDiscordClient(): Client {
  return new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
  });
}

export function createDiscordGateway(client: Client, env: EnvConfig): DiscordGateway {
  return {
    async deleteThread(threadId: string): Promise<void> {
      const channel = await client.channels.fetch(threadId);
      if (channel?.isThread()) {
        await channel.delete("Paddock session cleanup");
      }
    },
    async syncCourseRecordHolderRole(
      roleId: string,
      newHolderDiscordId: string | null,
      previousHolderDiscordId: string | null,
    ): Promise<void> {
      const guild = await client.guilds.fetch(env.DISCORD_GUILD_ID);
      if (previousHolderDiscordId && previousHolderDiscordId !== newHolderDiscordId) {
        const previousMember = await guild.members.fetch(previousHolderDiscordId).catch(() => null);
        if (previousMember) {
          await previousMember.roles.remove(roleId);
        }
      }
      if (newHolderDiscordId) {
        const nextMember = await guild.members.fetch(newHolderDiscordId).catch(() => null);
        if (nextMember) {
          await nextMember.roles.add(roleId);
        }
      }
    },
    async notifyUserOrFallback(discordUserId: string, content: string): Promise<void> {
      try {
        const user = await client.users.fetch(discordUserId);
        await user.send(content);
      } catch {
        const channel = await client.channels.fetch(env.NOTIFICATION_CHANNEL_ID);
        if (channel?.isSendable()) {
          await channel.send(`<@${discordUserId}> ${content}`);
        }
      }
    },
  };
}
