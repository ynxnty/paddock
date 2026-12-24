export interface DiscordGateway {
  deleteThread(threadId: string): Promise<void>;
  syncCourseRecordHolderRole(
    roleId: string,
    newHolderDiscordId: string | null,
    previousHolderDiscordId: string | null,
  ): Promise<void>;
  notifyUserOrFallback(discordUserId: string, content: string): Promise<void>;
}
