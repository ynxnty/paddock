import { type Client, DiscordAPIError } from "discord.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseEnv } from "../../src/config/index.js";
import { createDiscordGateway } from "../../src/discord/index.js";
import { VALID_ENV } from "../support/env.js";

const apiError = (code: number, status: number) =>
  new DiscordAPIError(
    { code, message: `code ${code}` },
    code,
    status,
    "GET",
    "https://discord",
    {},
  );

const VIEW = { key: "queue", waitingCount: 3, sessionPlayerCount: 12 } as const;

describe("discord_gateway", () => {
  let sent: string[];
  let sentMessages: unknown[];
  let edited: string[];
  let editMessage: (id: string) => Promise<unknown>;
  let fetchChannel: (id: string) => Promise<unknown>;
  let fetchMember: (id: string) => Promise<unknown>;

  let sendDirectMessage: (content: string) => Promise<unknown>;
  let roleMembers: () => { id: string }[];

  const gateway = () => {
    const client = {
      users: { fetch: async () => ({ send: (content: string) => sendDirectMessage(content) }) },
      channels: { fetch: (id: string) => fetchChannel(id) },
      guilds: {
        fetch: async () => ({
          memberCount: 0,
          members: { cache: { size: 0 }, fetch: (id: string) => fetchMember(id) },
          roles: {
            fetch: async () => ({
              members: { values: () => roleMembers().values() },
            }),
          },
        }),
      },
    };
    return createDiscordGateway(client as unknown as Client, parseEnv(VALID_ENV));
  };

  beforeEach(() => {
    roleMembers = () => [];
    sent = [];
    sentMessages = [];
    edited = [];
    editMessage = async (id) => {
      edited.push(id);
      return { id };
    };
    fetchMember = () => Promise.reject(apiError(10_007, 404));
    fetchChannel = async (channelId) => ({
      isSendable: () => true,
      isThread: () => false,
      messages: { edit: (id: string) => editMessage(id) },
      send: async (message: unknown) => {
        sent.push(channelId);
        sentMessages.push(message);
        return { id: "new-message" };
      },
    });
  });

  it("edits_an_existing_panel_message", async () => {
    expect(await gateway().publishPanel("ch", "old", VIEW)).toBe("old");
    expect({ sent, edited }).toEqual({ sent: [], edited: ["old"] });
  });

  it("reposts_a_panel_only_when_discord_says_the_message_is_gone", async () => {
    editMessage = () => Promise.reject(apiError(10_008, 404));
    expect(await gateway().publishPanel("ch", "old", VIEW)).toBe("new-message");
    expect(sent).toEqual(["ch"]);

    editMessage = () => Promise.reject(apiError(0, 503));
    await expect(gateway().publishPanel("ch", "old", VIEW)).rejects.toThrow();
    expect(sent).toEqual(["ch"]);
  });

  it("treats_an_already_deleted_thread_as_done_but_surfaces_other_errors", async () => {
    fetchChannel = () => Promise.reject(apiError(10_003, 404));
    await expect(gateway().deleteThread("t")).resolves.toBeUndefined();

    fetchChannel = () => Promise.reject(apiError(0, 503));
    await expect(gateway().deleteThread("t")).rejects.toThrow();
  });

  it("moves_the_record_holder_role_from_every_other_member_to_the_holder", async () => {
    const roleOwners = new Set(["old", "older"]);
    fetchMember = async (id) => ({
      id,
      roles: {
        add: async () => void roleOwners.add(id),
        remove: async () => void roleOwners.delete(id),
      },
    });
    roleMembers = () => [...roleOwners].map((id) => ({ id }));

    await gateway().syncRecordHolderRole("r", "new");
    expect([...roleOwners]).toEqual(["new"]);

    await gateway().syncRecordHolderRole("r", null);
    expect([...roleOwners]).toEqual([]);
  });

  it("takes_the_role_from_the_previous_holder_before_discord_js_has_cached_it", async () => {
    const roleOwners = new Set<string>();
    fetchMember = async (id) => ({
      id,
      roles: {
        add: async () => void roleOwners.add(id),
        remove: async () => void roleOwners.delete(id),
      },
    });
    // discord.js lists a new role member only after the gateway event arrives.
    roleMembers = () => [];
    const discord = gateway();

    await discord.syncRecordHolderRole("r", "first");
    await discord.syncRecordHolderRole("r", "second");
    expect([...roleOwners]).toEqual(["second"]);
  });

  it("skips_a_departed_record_holder_but_surfaces_other_errors", async () => {
    await expect(gateway().syncRecordHolderRole("r", "gone")).resolves.toBeUndefined();

    fetchMember = () => Promise.reject(apiError(0, 503));
    await expect(gateway().syncRecordHolderRole("r", "gone")).rejects.toThrow();
  });

  it("sends_a_notice_by_dm_and_mentions_the_player_in_the_channel_only_when_the_dm_fails", async () => {
    const directMessages: string[] = [];
    sendDirectMessage = async (content) => void directMessages.push(content);
    await gateway().notifyUserOrFallback("42", "notice");
    expect({ directMessages, sent }).toEqual({ directMessages: ["notice"], sent: [] });

    sendDirectMessage = () => Promise.reject(apiError(50_007, 403));
    await gateway().notifyUserOrFallback("42", "notice @everyone");
    expect(sent).toEqual([VALID_ENV.NOTIFICATION_CHANNEL_ID]);
    expect(sentMessages).toEqual([
      { content: "<@42> notice @everyone", allowedMentions: { users: ["42"] } },
    ]);
  });

  it("posts_a_time_attack_submission_to_the_approval_channel", async () => {
    await gateway().requestTaReview({
      id: 7,
      courseId: "spa",
      courseName: "Spa",
      playerId: 1,
      discordUserId: "42",
      ign: "Alice",
      timeMs: 114_321,
      videoUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      status: "PENDING",
      submittedAt: 0,
      reviewedByDiscordId: null,
      reason: null,
    });
    expect(sent).toEqual([VALID_ENV.TA_APPROVAL_CHANNEL_ID]);
    expect(JSON.stringify(sentMessages)).toContain("ta:approve:7");
  });

  it("posts_a_report_to_the_report_channel", async () => {
    await gateway().requestReportReview({
      id: 7,
      sessionId: 3,
      category: "malicious",
      videoUrl: "https://youtu.be/dQw4w9WgXcQ",
      status: "PENDING",
      createdAt: 0,
      reviewedByDiscordId: null,
      reporter: { playerId: 1, discordUserId: "42", ign: "Alice" },
      target: { playerId: 2, discordUserId: "43", ign: "Bob" },
    });
    expect(sent).toEqual([VALID_ENV.REPORT_CHANNEL_ID]);
    expect(JSON.stringify(sentMessages)).toContain("report:approve:7");
  });

  it("uploads_its_own_copy_of_a_result_proof_and_retries_when_the_image_is_unavailable", async () => {
    const proof = {
      id: 3,
      sessionId: 7,
      submittedByDiscordId: "42",
      attachmentUrl: "https://cdn.discordapp.com/ephemeral-attachments/1/2/Result.png?ex=1",
      archiveMessageId: null,
    };
    const download = vi.spyOn(globalThis, "fetch");
    download.mockResolvedValueOnce(new Response("image"));
    expect(await gateway().archiveProof(proof)).toBe("new-message");
    expect(sent).toEqual([VALID_ENV.PROOF_ARCHIVE_CHANNEL_ID]);
    expect(sentMessages).toEqual([
      {
        content: expect.stringMatching(/Session #7.*<@42>/),
        allowedMentions: { parse: [] },
        files: [{ attachment: Buffer.from("image"), name: "session-7-proof-3.png" }],
      },
    ]);

    download.mockResolvedValueOnce(new Response("expired", { status: 404 }));
    await expect(gateway().archiveProof(proof)).rejects.toThrow("404");
    expect(sent).toHaveLength(1);
    download.mockRestore();
  });

  it("surfaces_a_notice_that_neither_dm_nor_channel_accepts_so_it_is_retried", async () => {
    sendDirectMessage = () => Promise.reject(apiError(50_007, 403));
    fetchChannel = () => Promise.reject(apiError(0, 503));
    await expect(gateway().notifyUserOrFallback("42", "notice")).rejects.toThrow();
  });

  it("mentions_the_staff_role_in_a_staff_notice", async () => {
    await gateway().notifyStaff("Session #7");
    expect(sentMessages).toEqual([
      {
        content: `<@&${VALID_ENV.STAFF_ROLE_ID}> Session #7`,
        allowedMentions: { roles: [VALID_ENV.STAFF_ROLE_ID] },
      },
    ]);
  });
});
