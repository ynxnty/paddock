const REPEAT_INTERVAL_MS = 10 * 60 * 1000;
const MAX_MESSAGE_LENGTH = 1_500;

export interface ErrorReporterOptions {
  log: (error: unknown, message: string) => void;
  notify: (content: string) => Promise<void>;
  clock?: () => number;
}

/** Logs unexpected errors and forwards them to Staff. Never throws, so any handler may call it. */
export class ErrorReporter {
  private readonly lastNotifiedAt = new Map<string, number>();

  constructor(private readonly options: ErrorReporterOptions) {}

  async report(context: string, error: unknown): Promise<void> {
    this.options.log(error, context);

    const detail = (error instanceof Error ? `${error.name}: ${error.message}` : String(error))
      .replaceAll("```", "'''")
      .slice(0, MAX_MESSAGE_LENGTH);
    const signature = `${context}\n${detail}`;
    if (!this.shouldNotify(signature)) {
      return;
    }
    try {
      await this.options.notify(`⚠️ **${context}**\n\`\`\`\n${detail}\n\`\`\``);
    } catch (notifyError) {
      this.lastNotifiedAt.delete(signature);
      this.options.log(notifyError, "Failed to notify the admin log channel");
    }
  }

  /** A task that fails on every 15-second tick must not flood the channel. */
  private shouldNotify(signature: string): boolean {
    const now = (this.options.clock ?? Date.now)();
    for (const [key, notifiedAt] of this.lastNotifiedAt) {
      if (now - notifiedAt >= REPEAT_INTERVAL_MS) {
        this.lastNotifiedAt.delete(key);
      }
    }
    if (this.lastNotifiedAt.has(signature)) {
      return false;
    }
    this.lastNotifiedAt.set(signature, now);
    return true;
  }
}
