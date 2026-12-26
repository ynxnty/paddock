import { describe, expect, it } from "vitest";
import { PollingWorker } from "../../src/app/index.js";

describe("polling_worker", () => {
  it("runs_remaining_tasks_and_reports_when_one_fails", async () => {
    const ran: string[] = [];
    const errors: string[] = [];
    const worker = new PollingWorker({
      intervalMs: 15_000,
      tasks: [
        {
          name: "broken",
          run: () => {
            throw new Error("boom");
          },
        },
        {
          name: "outbox",
          run: async () => {
            ran.push("outbox");
          },
        },
      ],
      onTaskError: (name, error) => errors.push(`${name}: ${(error as Error).message}`),
    });

    await worker.runOnce();

    expect(ran).toEqual(["outbox"]);
    expect(errors).toEqual(["broken: boom"]);
  });

  it("skips_a_tick_while_the_previous_one_is_still_running", async () => {
    let started = 0;
    let release = () => {};
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const worker = new PollingWorker({
      intervalMs: 15_000,
      tasks: [
        {
          name: "slow",
          run: () => {
            started += 1;
            return blocked;
          },
        },
      ],
      onTaskError: () => {},
    });

    const first = worker.runOnce();
    await worker.runOnce();
    expect(started).toBe(1);

    release();
    await first;
    await worker.runOnce();
    expect(started).toBe(2);
  });

  it("runs_once_more_for_work_requested_during_a_tick", async () => {
    let started = 0;
    let release = () => {};
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const worker = new PollingWorker({
      intervalMs: 15_000,
      tasks: [
        {
          name: "slow",
          run: () => {
            started += 1;
            return blocked;
          },
        },
      ],
      onTaskError: () => {},
    });

    worker.runSoon();
    worker.runSoon();
    worker.runSoon();
    expect(started).toBe(1);

    release();
    await expect.poll(() => started).toBe(2);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(started).toBe(2);
  });

  it("stops_after_the_running_task_and_never_starts_another", async () => {
    const ran: string[] = [];
    let release = () => {};
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const worker = new PollingWorker({
      intervalMs: 1,
      tasks: [
        {
          name: "slow",
          run: async (stopSignal) => {
            await blocked;
            ran.push(stopSignal.aborted ? "slow, told to stop" : "slow");
          },
        },
        { name: "next", run: () => void ran.push("next") },
      ],
      onTaskError: () => {},
    });

    void worker.runOnce();
    const stopped = worker.stop().then(() => ran.push("stopped"));
    release();
    await stopped;
    // Startup may still be about to start the worker when a signal arrives.
    worker.start();
    await worker.runOnce();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(ran).toEqual(["slow, told to stop", "stopped"]);
  });
});
