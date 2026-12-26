import { describe, expect, it } from "vitest";
import { drawRotationCourses, rotationWeekStart } from "../../src/domain/index.js";

const TWELVE = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l"];

/** Deterministic generator, so a failing draw can be reproduced from its seed. */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16_807) % 2_147_483_647;
    return state / 2_147_483_647;
  };
}

function drawMany(active: string[], previousWeek: string[], replaced: string[] = []): string[][] {
  return Array.from({ length: 200 }, (_, index) =>
    drawRotationCourses(active, { previousWeek, replaced }, seededRandom(index + 1)),
  );
}

const overlap = (left: string[], right: string[]) => left.filter((id) => right.includes(id)).length;

describe("rotation_draw", () => {
  it("never_repeats_the_previous_week_when_six_or_more_courses_are_active", () => {
    for (const active of [TWELVE.slice(0, 6), TWELVE.slice(0, 7), TWELVE]) {
      for (const drawn of drawMany(active, ["a", "c", "e"])) {
        expect(new Set(drawn).size).toBe(3);
        expect(overlap(drawn, active)).toBe(3);
        expect(overlap(drawn, ["a", "c", "e"])).toBe(0);
      }
    }
  });

  it("repeats_only_as_many_courses_as_necessary_when_fewer_than_six_are_active", () => {
    for (const [active, repeats] of [
      [["a", "b", "c", "d", "e"], 1],
      [["a", "b", "c", "d"], 2],
      [["a", "b", "c"], 3],
    ] as const) {
      for (const drawn of drawMany([...active], ["a", "b", "c"])) {
        expect(new Set(drawn).size).toBe(3);
        expect(overlap(drawn, ["a", "b", "c"])).toBe(repeats);
      }
    }
  });

  it("can_draw_every_eligible_course", () => {
    expect(new Set(drawMany(TWELVE, ["a", "b", "c"]).flat())).toEqual(new Set(TWELVE.slice(3)));
  });

  it("avoids_replaced_courses_unless_that_would_repeat_the_previous_week", () => {
    for (const drawn of drawMany(TWELVE, ["a", "b", "c"], ["d", "e", "f"])) {
      expect(overlap(drawn, ["a", "b", "c", "d", "e", "f"])).toBe(0);
    }
    for (const drawn of drawMany(TWELVE.slice(0, 7), ["a", "b", "c"], ["d", "e", "f"])) {
      expect(drawn).toContain("g");
      expect(overlap(drawn, ["a", "b", "c"])).toBe(0);
    }
  });

  it("rejects_a_draw_with_fewer_than_three_active_courses", () => {
    expect(() =>
      drawRotationCourses(["a", "b"], { previousWeek: [], replaced: [] }, Math.random),
    ).toThrow("3");
  });
});

describe("rotation_week", () => {
  it("starts_every_monday_at_midnight_in_japan", () => {
    expect(rotationWeekStart(Date.parse("2026-12-27T23:59:59.999+09:00"))).toBe("2026-12-21");
    expect(rotationWeekStart(Date.parse("2026-12-28T00:00:00+09:00"))).toBe("2026-12-28");
    expect(rotationWeekStart(Date.parse("2027-01-03T23:59:59+09:00"))).toBe("2026-12-28");
  });
});
