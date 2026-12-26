import { describe, expect, it } from "vitest";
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
      current: [{ name: "鈴鹿サーキット", laps: 10 }],
      next: null,
    });
    expect(embed?.fields?.map((field) => field.value)).toEqual([
      "・鈴鹿サーキット（10周）",
      "未定",
    ]);
  });

  it("renders_the_ta_ranking_panel_for_current_courses_and_without_rotation", () => {
    const courses = [{ name: "鈴鹿サーキット", laps: 10 }];
    expect(json({ key: "ta_ranking", courses }).embed?.fields?.[0]?.name).toBe("鈴鹿サーキット");
    expect(json({ key: "ta_ranking", courses: null }).embed?.description).toBeTruthy();
  });
});
