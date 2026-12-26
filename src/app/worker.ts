export interface PollingTask {
  name: string;
  /** Must be idempotent: it runs on every tick and once more as recovery at startup. */
  run: () => Promise<void> | void;
}

export interface PollingWorkerOptions {
  intervalMs: number;
  /** Run in order on every tick. */
  tasks: readonly PollingTask[];
  onTaskError: (taskName: string, error: unknown) => void;
}

export class PollingWorker {
  private timer: NodeJS.Timeout | null = null;
  private currentTick: Promise<void> | null = null;
  private stopped = false;

  constructor(private readonly options: PollingWorkerOptions) {}

  async runOnce(): Promise<void> {
    if (this.stopped || this.currentTick !== null) {
      return;
    }
    this.currentTick = this.runTasks();
    try {
      await this.currentTick;
    } finally {
      this.currentTick = null;
    }
  }

  start(): void {
    if (this.stopped || this.timer !== null) {
      return;
    }
    this.timer = setInterval(() => void this.runOnce(), this.options.intervalMs);
  }

  /** Permanent. Resolves once the running task has finished; the tick's remaining tasks are skipped. */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    await this.currentTick;
  }

  private async runTasks(): Promise<void> {
    for (const task of this.options.tasks) {
      if (this.stopped) {
        return;
      }
      try {
        await task.run();
      } catch (error) {
        this.options.onTaskError(task.name, error);
      }
    }
  }
}
