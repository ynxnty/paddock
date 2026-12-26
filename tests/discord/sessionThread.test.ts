import { ChannelType, type Client, Collection, DiscordAPIError } from "discord.js";
import { beforeEach, describe, expect, it } from "vitest";
import type { SessionView, SessionViewParticipant } from "../../src/app/index.js";
import { parseEnv } from "../../src/config/index.js";
import { createDiscordGateway, renderSessionMessage } from "../../src/discord/index.js";
import { VALID_ENV } from "../support/env.js";

const UNDECIDED: Omit<SessionViewParticipant, "playerId" | "discordUserId" | "ign"> = {
  ready: false,
  votedCourseId: null,
  hostDeclined: false,
  hostVolunteered: false,
  declaredRank: null,
  isDnf: false,
  dnfVotes: { count: 0, needed: 2 },
  approved: false,
  mmr: null,
};

const VIEW: SessionView = {
  sessionId: 7,
  state: "READY_CHECK",
  expiresAt: 1_800_000_000_000,
  courses: [{ id: "suzuka", name: "鈴鹿サーキット", laps: 10 }],
  selectedCourse: null,
  hostDiscordId: null,
  roomId: null,
  participants: [
    { ...UNDECIDED, playerId: 1, discordUserId: "1", ign: "Alice", ready: true },
    { ...UNDECIDED, playerId: 2, discordUserId: "2", ign: "Bob" },
  ],
  support: {
    hostChange: { count: 0, needed: 1 },
    cancel: { count: 0, needed: 2 },
    finish: { count: 0, needed: 1 },
  },
  submission: {
    proofCount: 0,
    latestProofUrl: null,
    undeclaredPlayerIds: [],
    duplicateRanks: [],
    missingRanks: [1, 2],
    isApprovable: false,
    approval: { count: 0, needed: 2 },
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
      ["RACING", ["finish_race", "room_modal", "dispute"]],
      ["SUBMITTING", ["rank", "dnf_proxy", "approve", "dispute"]],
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

  const submitting = (
    results: Partial<SessionViewParticipant>[],
    submission: Partial<SessionView["submission"]> = {},
    state: SessionView["state"] = "SUBMITTING",
  ) => {
    const message = renderSessionMessage({
      ...VIEW,
      state,
      hostDiscordId: "1",
      participants: results.map((result, index) => ({
        ...UNDECIDED,
        playerId: index + 1,
        discordUserId: String(index + 1),
        ign: `IGN ${index + 1}`,
        ...result,
      })),
      submission: { ...VIEW.submission, ...submission },
    });
    return {
      embed: JSON.stringify(message.embeds),
      menus: message.components.map((row) => JSON.parse(JSON.stringify(row)).components[0]),
    };
  };

  it("shows_the_result_table_with_warnings_and_opens_approval_once_they_are_gone", () => {
    const open = submitting([{ declaredRank: 2 }, { declaredRank: 2 }, {}, { isDnf: true }], {
      undeclaredPlayerIds: [3],
      duplicateRanks: [2],
      missingRanks: [1, 3],
    });
    expect(open.embed).toMatch(
      /\*\*2位\*\* <@1> 👑.*\*\*2位\*\* <@2>.*\*\*未入力\*\* <@3>.*\*\*DNF\*\* <@4>/,
    );
    expect(open.embed).toContain("順位が未入力: 1人");
    expect(open.embed).toContain("順位が重複: 2位");
    expect(open.embed).not.toContain("該当者がいない順位");
    expect(open.embed).toContain("Result Proofが未提出");
    const [rank, dnf, approve] = open.menus;
    expect(rank.options.map(({ value }: { value: string }) => value)).toEqual(["1", "2", "3", "4"]);
    expect(dnf.options).toMatchObject([
      { label: "IGN 1", description: "P0001", value: "1" },
      { label: "IGN 2", value: "2" },
      { label: "IGN 3", value: "3" },
    ]);
    expect(approve.disabled).toBe(true);

    const ready = submitting([{ declaredRank: 2, approved: true }, { declaredRank: 1 }], {
      proofCount: 1,
      latestProofUrl: "https://cdn.discordapp.com/result.png",
      missingRanks: [],
      isApprovable: true,
      approval: { count: 1, needed: 2 },
    });
    expect(ready.embed).toMatch(/1位\*\* <@2>.*2位\*\* <@1> 👑 ✅/);
    expect(ready.embed).not.toContain("⚠️");
    expect(ready.embed).toContain("https://cdn.discordapp.com/result.png");
    expect(ready.menus[2]).toMatchObject({ disabled: false, label: "結果を承認（1 / 2）" });
  });

  it("shows_the_gap_that_is_left_once_everyone_has_declared", () => {
    const { embed } = submitting([{ declaredRank: 1 }, { declaredRank: 3 }, { isDnf: true }], {
      missingRanks: [2],
    });
    expect(embed).toContain("該当者がいない順位: 2位");
  });

  it("shows_staff_the_player_ids_and_the_proof_of_a_disputed_session", () => {
    const { embed, menus } = submitting(
      [{ declaredRank: 1 }, { isDnf: true }],
      { proofCount: 1, latestProofUrl: "https://cdn.discordapp.com/result.png" },
      "DISPUTED",
    );
    expect(embed).toMatch(/1位\*\* P0001 <@1>.*DNF\*\* P0002 <@2>/);
    expect(embed).toContain("https://cdn.discordapp.com/result.png");
    expect(menus).toEqual([]);
  });

  it("shows_a_reopened_table_that_still_has_too_few_finishers", () => {
    const { embed, menus } = submitting([{ isDnf: true }, { isDnf: true }], { proofCount: 1 });
    expect(embed).toContain("完走者が2人未満");
    expect(menus.map((menu) => menu.custom_id)).toEqual(["session:rank:7", "session:approve:7"]);
  });

  it("shows_the_mmr_changes_of_a_completed_session", () => {
    const { embed } = submitting(
      [
        { isDnf: true, mmr: { before: 1500, after: 1413 } },
        { declaredRank: 1, mmr: { before: 1500, after: 1612 } },
      ],
      {},
      "COMPLETED",
    );
    expect(embed).toMatch(/1位\*\* <@2> 1500 → 1612（\+112）.*DNF\*\* <@1> 1500 → 1413（-87）/);
    expect(embed).toContain("<t:1800000000:R>");
    expect(embed).not.toContain("提出状況");
  });

  it("stays_within_the_field_limit_of_discord_with_sixteen_players", () => {
    const longId = (index: number) => `12345678901234567${String(index).padStart(3, "0")}`;
    const busy = (index: number) => ({
      discordUserId: longId(index),
      declaredRank: 16,
      approved: true,
      dnfVotes: { count: 8, needed: 9 },
    });
    const table = Array.from({ length: 16 }, (_, index) => busy(index));
    expect(() => submitting(table)).not.toThrow();
    expect(() => submitting(table, {}, "DISPUTED")).not.toThrow();
  });

  it("reopens_an_archived_thread_before_changing_its_messages", async () => {
    const thread = {
      isSendable: () => true,
      isThread: () => true,
      archived: true,
      setArchived: async (archived: boolean) => {
        thread.archived = archived;
      },
      messages: {
        edit: async () => {
          if (thread.archived) {
            throw apiError(50_083, 400);
          }
          return { id: "m" };
        },
      },
    };
    const target = gateway(async () => thread);
    expect(await target.publishSessionMessage("t", "m", VIEW)).toBe("m");
  });

  it("deletes_the_old_message_before_a_repost_even_if_it_is_already_gone", async () => {
    const deleted: string[] = [];
    let error: Error | undefined;
    const channel = {
      isSendable: () => true,
      isThread: () => true,
      archived: false,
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
