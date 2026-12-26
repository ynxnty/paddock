import { ChannelType, type Client, Collection, DiscordAPIError } from "discord.js";
import { beforeEach, describe, expect, it } from "vitest";
import type { SessionView } from "../../src/app/index.js";
import { parseEnv } from "../../src/config/index.js";
import { createDiscordGateway, renderSessionMessage } from "../../src/discord/index.js";
import { VALID_ENV } from "../support/env.js";

const VIEW: SessionView = {
  sessionId: 7,
  state: "READY_CHECK",
  expiresAt: 1_800_000_000_000,
  courses: [{ name: "鈴鹿サーキット", laps: 10 }],
  participants: [
    { discordUserId: "1", ready: true },
    { discordUserId: "2", ready: false },
  ],
};

const apiError = (code: number, status: number) =>
  new DiscordAPIError({ code, message: "" }, code, status, "PUT", "https://discord", {});

describe("session_thread", () => {
  let threads: Collection<string, { id: string; name: string; ownerId: string; members: unknown }>;
  let created: unknown[];
  let invited: string[];
  let inviteError: (id: string) => Error | undefined;

  const members = {
    add: async (id: string) => {
      const error = inviteError(id);
      if (error !== undefined) {
        throw error;
      }
      invited.push(id);
    },
  };
  const gateway = (fetchChannel?: () => Promise<unknown>) => {
    const queueChannel = {
      type: ChannelType.GuildText,
      threads: {
        fetchActive: async () => ({ threads }),
        create: async (options: { name: string }) => {
          created.push(options);
          const thread = { id: "new", name: options.name, ownerId: "bot", members };
          threads.set(thread.id, thread);
          return thread;
        },
      },
    };
    const client = {
      user: { id: "bot" },
      channels: { fetch: fetchChannel ?? (async () => queueChannel) },
    };
    return createDiscordGateway(client as unknown as Client, parseEnv(VALID_ENV));
  };

  beforeEach(() => {
    threads = new Collection();
    created = [];
    invited = [];
    inviteError = () => undefined;
  });

  it("opens_one_private_thread_even_when_the_first_attempt_fails_halfway", async () => {
    threads.set("other", { id: "other", name: "session-7", ownerId: "someone", members });
    inviteError = (id) => (id === "2" ? apiError(0, 503) : undefined);
    await expect(gateway().openSessionThread(7, ["1", "2"])).rejects.toThrow();

    inviteError = () => undefined;
    expect(await gateway().openSessionThread(7, ["1", "2"])).toBe("new");
    expect(created).toEqual([
      expect.objectContaining({
        name: "session-7",
        type: ChannelType.PrivateThread,
        invitable: false,
      }),
    ]);
    expect(invited).toEqual(["1", "1", "2"]);
  });

  it("invites_the_others_when_a_player_has_left_the_server", async () => {
    inviteError = (id) => (id === "1" ? apiError(10_007, 404) : undefined);
    expect(await gateway().openSessionThread(7, ["1", "2"])).toBe("new");
    expect(invited).toEqual(["2"]);
  });

  it("gives_up_on_a_deleted_thread_but_retries_other_errors", async () => {
    const deleted = gateway(() => Promise.reject(apiError(10_003, 404)));
    expect(await deleted.publishSessionMessage("t", null, VIEW)).toBeNull();
    const failing = gateway(() => Promise.reject(apiError(0, 503)));
    await expect(failing.publishSessionMessage("t", null, VIEW)).rejects.toThrow();
  });

  it("mentions_everyone_and_offers_the_ready_button_only_during_the_ready_check", () => {
    const message = renderSessionMessage(VIEW);
    expect(message.content).toBe("<@1> <@2>");
    expect(message.allowedMentions).toEqual({ users: ["1", "2"] });
    expect(JSON.stringify(message.components)).toContain('"session:ready:7"');
    const embed = JSON.stringify(message.embeds);
    expect(embed).toContain("✅ <@1>");
    expect(embed).toContain("⬜ <@2>");
    expect(embed).toContain("<t:1800000000:R>");
    expect(embed).toContain("鈴鹿サーキット");

    expect(renderSessionMessage({ ...VIEW, state: "HOST_VOTE" }).components).toEqual([]);
    const cancelled = renderSessionMessage({ ...VIEW, state: "CANCELLED" });
    expect(cancelled.components).toEqual([]);
    expect(JSON.stringify(cancelled.embeds)).toContain("中止");
  });
});
