import type { DiscordGateway, PanelView } from "../../src/app/index.js";
import { initializeDatabase } from "../../src/app/index.js";
import { type DatabaseHandle, openDatabase } from "../../src/db/index.js";

export const TEST_COURSES = ["suzuka", "fuji", "spa", "monza", "interlagos", "red-bull-ring"].map(
  (id) => ({
    id,
    name: `Course ${id}`,
    laps: 10,
    active: true,
    record_holder_role_id: "100000000000000101",
  }),
);

export function openInitializedDatabase(): DatabaseHandle {
  const handle = openDatabase(":memory:");
  initializeDatabase(handle, { courses: TEST_COURSES }, 0);
  return handle;
}

/** In-memory Discord: panel messages live in a Map so tests can delete them like a moderator would. */
export class FakeDiscord implements DiscordGateway {
  readonly messages = new Map<string, { channelId: string; view: PanelView }>();
  readonly deletedThreads: string[] = [];
  readonly notifications: string[] = [];
  readonly adminLogs: string[] = [];
  readonly roleSyncs: string[] = [];
  readonly failingChannels = new Set<string>();
  offline = false;
  private nextMessageId = 1;

  private async call(): Promise<void> {
    await Promise.resolve();
    if (this.offline) {
      throw new Error("Discord unavailable");
    }
  }

  async deleteThread(threadId: string): Promise<void> {
    await this.call();
    this.deletedThreads.push(threadId);
  }

  async syncCourseRecordHolderRole(
    roleId: string,
    newHolderDiscordId: string | null,
    previousHolderDiscordId: string | null,
  ): Promise<void> {
    await this.call();
    this.roleSyncs.push(`${roleId}:${previousHolderDiscordId}->${newHolderDiscordId}`);
  }

  async notifyUserOrFallback(discordUserId: string, content: string): Promise<void> {
    await this.call();
    this.notifications.push(`${discordUserId}:${content}`);
  }

  async notifyAdminLog(content: string): Promise<void> {
    await this.call();
    this.adminLogs.push(content);
  }

  async publishPanel(
    channelId: string,
    existingMessageId: string | null,
    view: PanelView,
  ): Promise<string> {
    await this.call();
    if (this.failingChannels.has(channelId)) {
      throw new Error(`Missing Access: ${channelId}`);
    }
    const messageId =
      existingMessageId !== null && this.messages.has(existingMessageId)
        ? existingMessageId
        : `message-${this.nextMessageId++}`;
    this.messages.set(messageId, { channelId, view });
    return messageId;
  }
}
