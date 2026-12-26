export interface PollingTask {
  name: string;
  /**
   * Must be idempotent: it runs on every tick and once more as recovery at startup.
   * A long task should end early once `stopSignal` is aborted.
   */
  run: (stopSignal: AbortSignal) => Promise<void> | void;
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
  private rerunRequested = false;
  private readonly stopping = new AbortController();

  constructor(private readonly options: PollingWorkerOptions) {}

  async runOnce(): Promise<void> {
    if (this.stopping.signal.aborted || this.currentTick !== null) {
      return;
    }
    this.currentTick = this.runRequestedTicks();
    try {
      await this.currentTick;
    } finally {
      this.currentTick = null;
    }
  }

  /** Runs a tick now, or right after the running one, which may already be past the new work. */
  runSoon(): void {
    this.rerunRequested = true;
    void this.runOnce();
  }

  start(): void {
    if (this.stopping.signal.aborted || this.timer !== null) {
      return;
    }
    this.timer = setInterval(() => void this.runOnce(), this.options.intervalMs);
  }

  /** Permanent. Resolves once the running task has finished; the tick's remaining tasks are skipped. */
  async stop(): Promise<void> {
    this.stopping.abort();
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    await this.currentTick;
  }

  private async runRequestedTicks(): Promise<void> {
    do {
      this.rerunRequested = false;
      await this.runTasks();
    } while (this.rerunRequested && !this.stopping.signal.aborted);
  }

  private async runTasks(): Promise<void> {
    const { signal } = this.stopping;
    for (const task of this.options.tasks) {
      if (signal.aborted) {
        return;
      }
      try {
        await task.run(signal);
      } catch (error) {
        this.options.onTaskError(task.name, error);
      }
    }
  }
}
