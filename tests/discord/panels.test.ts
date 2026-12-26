import { describe, expect, it } from "vitest";
import type { RankedCourse } from "../../src/app/index.js";
import { renderPanel } from "../../src/discord/index.js";

const json = (view: Parameters<typeof renderPanel>[0]) => {
  const { embeds, components } = renderPanel(view);
  return {
    embed: embeds[0]?.toJSON(),
    customIds: components.flatMap((row) =>
      row.toJSON().components.map((button) => ("custom_id" in button ? button.custom_id : null)),
    ),
  };
};

describe("panel_rendering", () => {
  it("renders_the_queue_panel_with_stateless_join_and_leave_buttons", () => {
    const { embed, customIds } = json({ key: "queue", waitingCount: 3, sessionPlayerCount: 12 });
    expect(JSON.stringify(embed)).toContain("3 / 12");
    expect(customIds).toEqual(["queue:join", "queue:leave"]);
  });

  it("renders_both_rotation_weeks_with_laps_and_a_placeholder_when_undecided", () => {
    const { embed } = json({
      key: "rotation",
      current: [{ id: "suzuka", name: "鈴鹿サーキット", laps: 10 }],
      next: null,
    });
    expect(embed?.fields?.map((field) => field.value)).toEqual([
      "・鈴鹿サーキット（10周）",
      "未定",
    ]);
  });

  it("renders_the_ta_ranking_panel_for_current_courses_and_without_rotation", () => {
    const course = { id: "suzuka", name: "鈴鹿サーキット", laps: 10 };
    const ranking = [
      { ign: "a_b", timeMs: 114_321 },
      { ign: "Bob", timeMs: 120_000 },
    ];
    const fields = (courses: RankedCourse[]) => json({ key: "ta_ranking", courses }).embed?.fields;
    expect(fields([{ ...course, ranking }])).toEqual([
      { name: "鈴鹿サーキット", value: "**1位** `1:54.321` a\\_b\n**2位** `2:00.000` Bob" },
    ]);
    expect(fields([{ ...course, ranking: [] }])?.[0]?.value).toContain("ありません");
    expect(json({ key: "ta_ranking", courses: null }).embed?.description).toBeTruthy();
  });

  it("splits_a_ranking_that_exceeds_the_field_length_of_discord", () => {
    const ranking = Array.from({ length: 25 }, () => ({ ign: "*".repeat(32), timeMs: 114_321 }));
    const course = { id: "suzuka", name: "鈴鹿サーキット", laps: 10, ranking };
    const fields = json({ key: "ta_ranking", courses: [course] }).embed?.fields ?? [];
    expect(fields.length).toBeGreaterThan(1);
    expect(fields.flatMap((field) => field.value.split("\n"))).toHaveLength(25);
  });
});
