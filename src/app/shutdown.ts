import type { DatabaseHandle } from "../db/index.js";
import type { PollingWorker } from "./worker.js";

export interface GracefulShutdownOptions {
  worker: PollingWorker;
  /** Refuses new interactions and resolves once the running ones have finished. */
  stopInteractions: () => Promise<void>;
  disconnectDiscord: () => Promise<void>;
  dbHandle: DatabaseHandle;
  /** A step that takes longer is abandoned, so the supervisor never has to kill the process. */
  stepTimeoutMs: number;
  onStepError: (step: string, error: unknown) => void;
}

/** Stops the bot in dependency order: work that needs Discord and SQLite ends before they close. */
export class GracefulShutdown {
  private running: Promise<void> | null = null;

  constructor(private readonly options: GracefulShutdownOptions) {}

  get started(): boolean {
    return this.running !== null;
  }

  /** Never rejects. Repeated calls share the first run. */
  run(): Promise<void> {
    this.running ??= this.runSteps();
    return this.running;
  }

  private async runSteps(): Promise<void> {
    const { worker, stopInteractions, disconnectDiscord, dbHandle } = this.options;
    await this.step("polling worker", () => worker.stop());
    await this.step("interactions", stopInteractions);
    await this.step("Discord client", disconnectDiscord);
    await this.step("SQLite", async () => void dbHandle.sqlite.close());
  }

  private async step(name: string, run: () => Promise<void>): Promise<void> {
    const { stepTimeoutMs, onStepError } = this.options;
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`Timed out after ${stepTimeoutMs}ms`)),
        stepTimeoutMs,
      );
    });
    try {
      await Promise.race([run(), timeout]);
    } catch (error) {
      onStepError(name, error);
    } finally {
      clearTimeout(timer);
    }
  }
}
