import type { DiscordGateway, PanelView, SessionView } from "../../src/app/index.js";
import { initializeDatabase } from "../../src/app/index.js";
import { type DatabaseHandle, openDatabase } from "../../src/db/index.js";
import type { Report, ResultProof, TaSubmission } from "../../src/domain/index.js";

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

/** In-memory Discord: panel messages live in a Map so tests can delete them as if removed in Discord. */
export class FakeDiscord implements DiscordGateway {
  readonly messages = new Map<string, { channelId: string; view: PanelView }>();
  /** Session threads by ID, with the latest version of their one message. */
  readonly threads = new Map<
    string,
    {
      sessionId: number;
      members: string[];
      view?: SessionView;
      messageId?: string;
      /** How many messages were posted, and so notified the Players, rather than edited. */
      posts: number;
    }
  >();
  readonly deletedThreads: string[] = [];
  readonly notifications: string[] = [];
  readonly taReviews: TaSubmission[] = [];
  readonly reportReviews: Report[] = [];
  readonly archivedProofs: ResultProof[] = [];
  readonly adminLogs: string[] = [];
  readonly staffNotices: string[] = [];
  readonly roleSyncs: string[] = [];
  readonly failingChannels = new Set<string>();
  offline = false;
  invitesFail = false;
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

  async openSessionThread(sessionId: number): Promise<string> {
    await this.call();
    const threadId = `thread-${sessionId}`;
    this.threads.set(threadId, { sessionId, members: [], posts: 0 });
    return threadId;
  }

  async inviteToThread(threadId: string, memberDiscordIds: string[]): Promise<void> {
    await this.call();
    if (this.invitesFail) {
      throw new Error("Invites unavailable");
    }
    this.threads.get(threadId)?.members.push(...memberDiscordIds);
  }

  async publishSessionMessage(
    threadId: string,
    existingMessageId: string | null,
    view: SessionView,
  ): Promise<string | null> {
    await this.call();
    const thread = this.threads.get(threadId);
    if (thread === undefined) {
      return null;
    }
    thread.view = view;
    if (thread.messageId === undefined || thread.messageId !== existingMessageId) {
      thread.messageId = `message-${this.nextMessageId++}`;
      thread.posts += 1;
    }
    return thread.messageId;
  }

  async deleteMessage(channelId: string, messageId: string): Promise<void> {
    await this.call();
    const thread = this.threads.get(channelId);
    if (thread?.messageId === messageId) {
      thread.messageId = undefined;
    }
  }

  async syncRecordHolderRole(roleId: string, holderDiscordId: string | null): Promise<void> {
    await this.call();
    this.roleSyncs.push(`${roleId}:${holderDiscordId}`);
  }

  async notifyUserOrFallback(discordUserId: string, content: string): Promise<void> {
    await this.call();
    this.notifications.push(`${discordUserId}:${content}`);
  }

  async archiveProof(proof: ResultProof): Promise<string> {
    await this.call();
    this.archivedProofs.push(proof);
    return `archived-${proof.id}`;
  }

  async requestTaReview(submission: TaSubmission): Promise<void> {
    await this.call();
    this.taReviews.push(submission);
  }

  async requestReportReview(report: Report): Promise<void> {
    await this.call();
    this.reportReviews.push(report);
  }

  async notifyAdminLog(content: string): Promise<void> {
    await this.call();
    this.adminLogs.push(content);
  }

  async notifyStaff(content: string): Promise<void> {
    await this.call();
    this.staffNotices.push(content);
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
