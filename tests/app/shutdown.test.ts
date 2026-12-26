import { describe, expect, it } from "vitest";
import { GracefulShutdown, PollingWorker } from "../../src/app/index.js";
import { openInitializedDatabase } from "../support/app.js";

function createShutdown(overrides: {
  taskRun?: () => Promise<void>;
  disconnectDiscord?: () => Promise<void>;
}) {
  const events: string[] = [];
  const dbHandle = openInitializedDatabase();
  const logDatabase = (event: string) =>
    events.push(`${event} (database ${dbHandle.sqlite.open ? "open" : "closed"})`);
  const worker = new PollingWorker({
    intervalMs: 15_000,
    tasks: [
      {
        name: "task",
        run: async () => {
          await overrides.taskRun?.();
          logDatabase("task finished");
        },
      },
    ],
    onTaskError: () => {},
  });
  const shutdown = new GracefulShutdown({
    worker,
    stopInteractions: async () => void logDatabase("interactions stopped"),
    disconnectDiscord: async () => {
      logDatabase("discord disconnected");
      await overrides.disconnectDiscord?.();
    },
    dbHandle,
    stepTimeoutMs: 20,
    onStepError: (step, error) => events.push(`${step}: ${(error as Error).message}`),
  });
  return { events, dbHandle, worker, shutdown };
}

describe("graceful_shutdown", () => {
  it("finishes_running_work_then_disconnects_discord_then_closes_sqlite", async () => {
    const { events, dbHandle, worker, shutdown } = createShutdown({
      taskRun: () => new Promise((resolve) => setTimeout(resolve, 5)),
    });
    void worker.runOnce();

    await shutdown.run();

    expect(events).toEqual([
      "task finished (database open)",
      "interactions stopped (database open)",
      "discord disconnected (database open)",
    ]);
    expect(dbHandle.sqlite.open).toBe(false);
  });

  it("runs_once_when_signalled_repeatedly", async () => {
    const { events, shutdown } = createShutdown({});
    expect(shutdown.started).toBe(false);

    const first = shutdown.run();
    expect(shutdown.started).toBe(true);
    await Promise.all([first, shutdown.run()]);

    expect(events).toEqual([
      "interactions stopped (database open)",
      "discord disconnected (database open)",
    ]);
  });

  it("still_closes_sqlite_when_a_step_hangs_or_fails", async () => {
    const { events, dbHandle, worker, shutdown } = createShutdown({
      taskRun: () => new Promise(() => {}),
      disconnectDiscord: async () => {
        throw new Error("socket error");
      },
    });
    void worker.runOnce();

    await shutdown.run();

    expect(events).toEqual([
      "polling worker: Timed out after 20ms",
      "interactions stopped (database open)",
      "discord disconnected (database open)",
      "Discord client: socket error",
    ]);
    expect(dbHandle.sqlite.open).toBe(false);
  });
});
