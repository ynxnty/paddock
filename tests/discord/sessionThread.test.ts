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
  courses: [{ id: "suzuka", name: "鈴鹿サーキット", laps: 10 }],
  selectedCourse: null,
  hostDiscordId: null,
  roomId: null,
  participants: [
    {
      discordUserId: "1",
      ready: true,
      votedCourseId: null,
      hostDeclined: false,
      hostVolunteered: false,
    },
    {
      discordUserId: "2",
      ready: false,
      votedCourseId: null,
      hostDeclined: false,
      hostVolunteered: false,
    },
  ],
  support: {
    hostChange: { count: 0, needed: 1 },
    cancel: { count: 0, needed: 2 },
    finish: { count: 0, needed: 1 },
  },
  cancellation: null,
};

const customIds = (view: SessionView) =>
  [...JSON.stringify(renderSessionMessage(view).components).matchAll(/"custom_id":"([^"]+)"/g)].map(
    (match) => match[1],
  );

const apiError = (code: number, status: number) =>
  new DiscordAPIError({ code, message: "" }, code, status, "PUT", "https://discord", {});

describe("session_thread", () => {
  let threads: Collection<string, { id: string; name: string; ownerId: string }>;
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
          const thread = { id: "new", name: options.name, ownerId: "bot" };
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

  it("reuses_the_thread_that_an_earlier_attempt_created", async () => {
    threads.set("other", { id: "other", name: "session-7", ownerId: "someone" });
    expect(await gateway().openSessionThread(7)).toBe("new");
    expect(await gateway().openSessionThread(7)).toBe("new");
    expect(created).toEqual([
      expect.objectContaining({
        name: "session-7",
        type: ChannelType.PrivateThread,
        invitable: false,
      }),
    ]);
  });

  it("invites_the_others_when_a_player_has_left_the_server", async () => {
    const thread = async () => ({ isThread: () => true, members });
    inviteError = (id) => (id === "1" ? apiError(10_007, 404) : undefined);
    await gateway(thread).inviteToThread("new", ["1", "2"]);
    expect(invited).toEqual(["2"]);

    inviteError = () => apiError(0, 503);
    await expect(gateway(thread).inviteToThread("new", ["1"])).rejects.toThrow();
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

    expect(customIds({ ...VIEW, state: "HOST_VOTE" })).not.toContain("session:ready:7");
    const cancelled = renderSessionMessage({
      ...VIEW,
      state: "CANCELLED",
      cancellation: "ready_check_timeout",
    });
    expect(cancelled.components).toEqual([]);
    expect(JSON.stringify(cancelled.embeds)).toContain("中止");
  });

  it("offers_only_the_controls_that_the_current_state_accepts", () => {
    const beforeRace = ["host_decline", "host_volunteer", "host_change", "cancel_vote"];
    const expected: [SessionView["state"], string[]][] = [
      ["HOST_VOTE", ["vote", ...beforeRace]],
      ["ROOM_SETUP", ["room_modal", ...beforeRace]],
      ["RACING", ["finish_race", "room_modal"]],
      ["SUBMITTING", []],
      ["DISPUTED", []],
      ["COMPLETED", []],
      ["CANCELLED", []],
    ];
    for (const [state, actions] of expected) {
      expect(customIds({ ...VIEW, state })).toEqual(actions.map((name) => `session:${name}:7`));
    }
  });

  it("shows_the_votes_the_host_and_then_the_room", () => {
    const [first, second] = VIEW.participants;
    if (first === undefined || second === undefined) {
      throw new Error("The view needs two participants");
    }
    const voting = renderSessionMessage({
      ...VIEW,
      state: "HOST_VOTE",
      hostDiscordId: "1",
      participants: [first, { ...second, votedCourseId: "suzuka", hostVolunteered: true }],
      support: { ...VIEW.support, cancel: { count: 1, needed: 2 } },
    });
    const votingEmbed = JSON.stringify(voting.embeds);
    expect(votingEmbed).toContain("鈴鹿サーキット（10周）: 1票");
    expect(votingEmbed).toContain("⬜ <@1> 👑 Host");
    expect(votingEmbed).toContain("✅ <@2>（Hostに立候補）");
    expect(JSON.stringify(voting.components)).toContain("中止に同意（1 / 2）");

    const racing = renderSessionMessage({
      ...VIEW,
      state: "RACING",
      hostDiscordId: "1",
      selectedCourse: { id: "suzuka", name: "鈴鹿サーキット", laps: 10 },
      roomId: "1234567890123456",
    });
    expect(racing.content).toBe("<@1> <@2>");
    const racingEmbed = JSON.stringify(racing.embeds);
    expect(racingEmbed).toContain("鈴鹿サーキット（10周）");
    expect(racingEmbed).toContain("`1234 5678 9012 3456`");
  });

  it("deletes_the_old_message_before_a_repost_even_if_it_is_already_gone", async () => {
    const deleted: string[] = [];
    let error: Error | undefined;
    const channel = {
      isSendable: () => true,
      messages: {
        delete: async (id: string) => {
          if (error !== undefined) {
            throw error;
          }
          deleted.push(id);
        },
      },
    };
    const target = gateway(async () => channel);
    await target.deleteMessage("t", "m");
    expect(deleted).toEqual(["m"]);
    error = apiError(10_008, 404);
    await target.deleteMessage("t", "m");
    error = apiError(0, 503);
    await expect(target.deleteMessage("t", "m")).rejects.toThrow();
  });
});
