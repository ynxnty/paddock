import { MessageFlags, type ModalBuilder } from "discord.js";
import { describe, expect, it } from "vitest";
import {
  type ComponentHandler,
  createCancelVoteHandler,
  createCourseVoteHandler,
  createFinishRaceHandler,
  createHostChangeHandler,
  createHostDeclineHandler,
  createHostVolunteerHandler,
  createRoomIdButtonHandler,
  createRoomIdModalHandler,
} from "../../src/discord/index.js";

/** Runs a handler for Session 7 as user 42, and returns what they see. */
async function interact<I>(
  handler: ComponentHandler<I>,
  input: { values?: string[]; text?: string } = {},
) {
  const replies: { content: string; flags: unknown }[] = [];
  const modals: ModalBuilder[] = [];
  const interaction = {
    user: { id: "42" },
    values: input.values ?? [],
    fields: { getTextInputValue: () => input.text },
    reply: async (reply: (typeof replies)[number]) => void replies.push(reply),
    showModal: async (modal: ModalBuilder) => void modals.push(modal),
  } as unknown as I;
  await handler(interaction, { domain: "session", action: "any", id: "7" });
  for (const reply of replies) {
    expect(reply.flags).toBe(MessageFlags.Ephemeral);
  }
  return { text: replies.map((reply) => reply.content).join("\n"), modals };
}

const RECORDED = { outcome: "recorded", count: 3, needed: 7 } as const;
const WITHDRAWN = { outcome: "withdrawn", count: 2, needed: 7 } as const;

describe("session_controls", () => {
  it("passes_on_the_session_the_player_and_the_selected_course", async () => {
    const calls: unknown[] = [];
    const vote = createCourseVoteHandler((...args) => {
      calls.push(args);
      return { outcome: "voted" };
    });
    expect((await interact(vote, { values: ["suzuka"] })).text).toContain("投票しました");
    expect(calls).toEqual([[7, "42", "suzuka"]]);
  });

  it("explains_why_an_action_was_refused", async () => {
    const answers = [
      interact(createCourseVoteHandler(() => ({ outcome: "closed" }))),
      interact(createHostDeclineHandler(() => ({ outcome: "not_host" }))),
      interact(createHostVolunteerHandler(() => ({ outcome: "already_host" }))),
      interact(createHostChangeHandler(() => ({ outcome: "is_host" }))),
      interact(createCancelVoteHandler(() => ({ outcome: "not_participant" }))),
      interact(
        createFinishRaceHandler(() => ({ outcome: "too_early", opensAt: 1_800_000_000_000 })),
      ),
      interact(createRoomIdModalHandler(() => ({ outcome: "invalid" }))),
    ];
    expect((await Promise.all(answers)).map(({ text }) => text)).toEqual([
      expect.stringContaining("終了"),
      expect.stringContaining("Hostのみ"),
      expect.stringContaining("すでにHost"),
      expect.stringContaining("Hostを辞退"),
      expect.stringContaining("参加者ではありません"),
      expect.stringContaining("<t:1800000000:T>"),
      expect.stringContaining("16桁"),
    ]);
  });

  it("tells_how_many_more_votes_a_majority_needs", async () => {
    for (const create of [
      createHostChangeHandler,
      createCancelVoteHandler,
      createFinishRaceHandler,
    ]) {
      expect((await interact(create(() => RECORDED))).text).toContain("3 / 7");
      expect((await interact(create(() => WITHDRAWN))).text).toMatch(/取り消しました.*2 \/ 7/);
      expect((await interact(create(() => ({ outcome: "passed" })))).text).not.toBe("");
    }
  });

  it("opens_the_room_id_modal_only_for_the_host", async () => {
    const allowed = await interact(createRoomIdButtonHandler(() => ({ outcome: "allowed" })));
    expect(JSON.stringify(allowed.modals)).toContain('"session:room_modal:7"');
    expect(allowed.text).toBe("");

    const refused = await interact(createRoomIdButtonHandler(() => ({ outcome: "not_host" })));
    expect(refused.modals).toEqual([]);
    expect(refused.text).toContain("Hostのみ");
  });

  it("submits_the_room_id_as_typed", async () => {
    const calls: unknown[] = [];
    const submit = createRoomIdModalHandler((...args) => {
      calls.push(args);
      return { outcome: "started" };
    });
    expect((await interact(submit, { text: "1234 5678" })).text).toContain("通知しました");
    expect(calls).toEqual([[7, "42", "1234 5678"]]);
  });
});
