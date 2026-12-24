import type { DatabaseHandle } from "../db/index.js";
import type { DiscordGateway } from "./ports.js";

export interface PollingWorkerOptions {
  intervalMs: number;
  dbHandle: DatabaseHandle;
  gateway: DiscordGateway;
  onTickError: (error: unknown) => void;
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
      // Recovery and periodic handlers (session timeouts, weekly rotation, penalty decay, pending_effects)
      // will be registered here as each subsystem is implemented.
      void this.options.dbHandle;
      void this.options.gateway;
    } finally {
      this.running = false;
    }
  }

  start(): void {
    if (this.timer !== null) {
      return;
    }
    this.timer = setInterval(() => {
      void this.runOnce().catch((error: unknown) => {
        this.options.onTickError(error);
      });
    }, this.options.intervalMs);
  }

  stop(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
