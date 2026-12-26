import { describe, expect, it } from "vitest";
import { ErrorReporter } from "../../src/app/index.js";

describe("error_reporter", () => {
  const create = (notify: (content: string) => Promise<void>) => {
    const logged: string[] = [];
    const time = { now: 0 };
    const reporter = new ErrorReporter({
      log: (_error, message) => logged.push(message),
      notify,
      clock: () => time.now,
    });
    return { reporter, logged, time };
  };

  it("sends_context_and_message_to_the_admin_log_within_discord_length_limit", async () => {
    const sent: string[] = [];
    const { reporter } = create(async (content) => void sent.push(content));

    await reporter.report("Polling worker: outbox", new Error("x".repeat(5_000)));

    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("Polling worker: outbox");
    expect(sent[0]).toContain("xxx");
    expect(sent[0]?.length).toBeLessThanOrEqual(2_000);
  });

  it("logs_every_error_but_notifies_a_repeating_one_once_per_ten_minutes", async () => {
    const sent: string[] = [];
    const { reporter, logged, time } = create(async (content) => void sent.push(content));

    await reporter.report("tick", new Error("same"));
    time.now = 599_999;
    await reporter.report("tick", new Error("same"));
    await reporter.report("tick", new Error("different"));
    expect(sent).toHaveLength(2);

    time.now = 600_000;
    await reporter.report("tick", new Error("same"));
    expect(sent).toHaveLength(3);
    expect(logged).toHaveLength(4);
  });

  it("does_not_throw_when_the_admin_log_is_unreachable", async () => {
    const { reporter, logged } = create(() => Promise.reject(new Error("Discord down")));
    await expect(reporter.report("tick", new Error("boom"))).resolves.toBeUndefined();
    expect(logged).toEqual(["tick", "Failed to notify the admin log channel"]);
  });

  it("notifies_a_repeated_error_again_if_the_first_notification_failed", async () => {
    let online = false;
    const sent: string[] = [];
    const { reporter } = create(async (content) => {
      if (!online) {
        throw new Error("Discord down");
      }
      sent.push(content);
    });

    await reporter.report("tick", new Error("boom"));
    online = true;
    await reporter.report("tick", new Error("boom"));

    expect(sent).toHaveLength(1);
  });
});
