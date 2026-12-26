import { type Client, DiscordAPIError } from "discord.js";
import { beforeEach, describe, expect, it } from "vitest";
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
  let edited: string[];
  let editMessage: (id: string) => Promise<unknown>;
  let fetchChannel: (id: string) => Promise<unknown>;
  let fetchMember: (id: string) => Promise<unknown>;

  const gateway = () => {
    const client = {
      channels: { fetch: (id: string) => fetchChannel(id) },
      guilds: { fetch: async () => ({ members: { fetch: (id: string) => fetchMember(id) } }) },
    };
    return createDiscordGateway(client as unknown as Client, parseEnv(VALID_ENV));
  };

  beforeEach(() => {
    sent = [];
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
      send: async () => {
        sent.push(channelId);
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

  it("skips_departed_members_in_role_sync_but_surfaces_other_errors", async () => {
    await expect(gateway().syncCourseRecordHolderRole("r", "a", "b")).resolves.toBeUndefined();

    fetchMember = () => Promise.reject(apiError(0, 503));
    await expect(gateway().syncCourseRecordHolderRole("r", "a", "b")).rejects.toThrow();
  });
});
