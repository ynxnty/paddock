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
});
