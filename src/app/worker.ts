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
  private running = false;

  constructor(private readonly options: PollingWorkerOptions) {}

  async runOnce(): Promise<void> {
    if (this.running) {
      return;
    }
    this.running = true;
    try {
      for (const task of this.options.tasks) {
        try {
          await task.run();
        } catch (error) {
          this.options.onTaskError(task.name, error);
        }
      }
    } finally {
      this.running = false;
    }
  }

  start(): void {
    if (this.timer !== null) {
      return;
    }
    this.timer = setInterval(() => void this.runOnce(), this.options.intervalMs);
  }

  stop(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
