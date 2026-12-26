import { extname } from "node:path";
import {
  ChannelType,
  Client,
  DiscordAPIError,
  GatewayIntentBits,
  RESTJSONErrorCodes,
  type SendableChannels,
  ThreadAutoArchiveDuration,
} from "discord.js";
import type { DiscordGateway } from "../app/index.js";
import type { EnvConfig } from "../config/index.js";
import { type PanelMessage, renderPanel } from "./panels.js";
import { renderReportReview } from "./report.js";
import { renderSessionMessage, type SessionMessage } from "./sessionMessage.js";
import { renderTaReview } from "./timeAttack.js";

const DOWNLOAD_TIMEOUT_MS = 10_000;

/** The bot opened the thread itself, so missing access can only be about the invited user. */
const UNINVITABLE_CODES = [
  RESTJSONErrorCodes.UnknownMember,
  RESTJSONErrorCodes.UnknownUser,
  RESTJSONErrorCodes.MissingAccess,
];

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
    if (channel.isThread() && channel.archived) {
      // Discord archives a quiet thread after a day, and then refuses edits and deletions in it.
      await channel.setArchived(false);
    }
    return channel;
  }

  async function publish(
    channelId: string,
    existingMessageId: string | null,
    message: PanelMessage | SessionMessage,
  ): Promise<string> {
    const channel = await fetchSendableChannel(channelId);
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
  }

  /**
   * The member each Record Holder role was last given to. discord.js lists them in `role.members`
   * only after a gateway event, which may arrive later than the next sync.
   */
  const lastHolders = new Map<string, string>();

  return {
    async openSessionThread(sessionId) {
      const channel = await client.channels.fetch(env.QUEUE_CHANNEL_ID);
      if (channel?.type !== ChannelType.GuildText) {
        throw new Error(`Channel ${env.QUEUE_CHANNEL_ID} is not a text channel`);
      }
      const name = `session-${sessionId}`;
      // An earlier attempt may have failed after Discord created the thread.
      const { threads } = await channel.threads.fetchActive();
      const thread =
        threads.find((active) => active.name === name && active.ownerId === client.user?.id) ??
        (await channel.threads.create({
          name,
          type: ChannelType.PrivateThread,
          invitable: false,
          autoArchiveDuration: ThreadAutoArchiveDuration.OneDay,
        }));
      return thread.id;
    },
    async inviteToThread(threadId, memberDiscordIds) {
      await ignoreApiError(RESTJSONErrorCodes.UnknownChannel, async () => {
        const thread = await client.channels.fetch(threadId);
        if (!thread?.isThread()) {
          throw new Error(`Channel ${threadId} is not a thread`);
        }
        for (const memberId of memberDiscordIds) {
          // Players who left the server cannot be invited, and must not keep the others waiting.
          await ignoreApiError(UNINVITABLE_CODES, () => thread.members.add(memberId));
        }
      });
    },
    async publishSessionMessage(threadId, existingMessageId, view) {
      const messageId = await ignoreApiError(RESTJSONErrorCodes.UnknownChannel, () =>
        publish(threadId, existingMessageId, renderSessionMessage(view)),
      );
      return messageId ?? null;
    },
    async deleteMessage(channelId, messageId) {
      const goneCodes = [RESTJSONErrorCodes.UnknownChannel, RESTJSONErrorCodes.UnknownMessage];
      await ignoreApiError(goneCodes, async () => {
        const channel = await fetchSendableChannel(channelId);
        await channel.messages.delete(messageId);
      });
    },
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
    async archiveProof({ id, sessionId, submittedByDiscordId, attachmentUrl }) {
      // discord.js would upload the error page of an expired URL as if it were the image.
      const image = await fetch(attachmentUrl, {
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      });
      if (!image.ok) {
        throw new Error(`Result Proof ${id} could not be downloaded: HTTP ${image.status}`);
      }
      const file = {
        attachment: Buffer.from(await image.arrayBuffer()),
        name: `session-${sessionId}-proof-${id}${extname(new URL(attachmentUrl).pathname)}`,
      };
      const channel = await fetchSendableChannel(env.PROOF_ARCHIVE_CHANNEL_ID);
      const message = await channel.send({
        content: `Session #${sessionId} のResult Proof（提出者: <@${submittedByDiscordId}>）`,
        allowedMentions: { parse: [] },
        files: [file],
      });
      return message.id;
    },
    async requestTaReview(submission) {
      const channel = await fetchSendableChannel(env.TA_APPROVAL_CHANNEL_ID);
      await channel.send(renderTaReview(submission));
    },
    async requestReportReview(report) {
      const channel = await fetchSendableChannel(env.REPORT_CHANNEL_ID);
      await channel.send(renderReportReview(report));
    },
    async notifyAdminLog(content) {
      const channel = await fetchSendableChannel(env.ADMIN_LOG_CHANNEL_ID);
      await channel.send({ content, allowedMentions: { parse: [] } });
    },
    async notifyStaff(content) {
      const channel = await fetchSendableChannel(env.ADMIN_LOG_CHANNEL_ID);
      await channel.send({
        content: `<@&${env.STAFF_ROLE_ID}> ${content}`,
        allowedMentions: { roles: [env.STAFF_ROLE_ID] },
      });
    },
    async publishPanel(channelId, existingMessageId, view) {
      return publish(channelId, existingMessageId, renderPanel(view));
    },
  };
}

/** Resolves to undefined when Discord answers with one of `codes`; other failures are rethrown. */
async function ignoreApiError<T>(
  codes: number | readonly number[],
  call: () => Promise<T>,
): Promise<T | undefined> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof DiscordAPIError && [codes].flat().includes(Number(error.code))) {
      return undefined;
    }
    throw error;
  }
}
