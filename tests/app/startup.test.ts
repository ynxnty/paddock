import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { initializeDatabase } from "../../src/app/index.js";
import type { MapConfig } from "../../src/config/index.js";
import { type DatabaseHandle, openDatabase, schema } from "../../src/db/index.js";

const course = (id: string, overrides: Partial<MapConfig["courses"][number]> = {}) => ({
  id,
  name: id.toUpperCase(),
  laps: 10,
  active: true,
  record_holder_role_id: "100000000000000101",
  ...overrides,
});

describe("startup_initialization", () => {
  let handle: DatabaseHandle;

  beforeEach(() => {
    handle = openDatabase(":memory:");
  });
  afterEach(() => {
    handle.sqlite.close();
  });

  it("migrates_and_seeds_one_active_season_across_restarts", () => {
    const mapConfig = { courses: [course("suzuka"), course("fuji"), course("spa")] };

    initializeDatabase(handle, mapConfig, 1_000);
    initializeDatabase(handle, mapConfig, 2_000);

    expect(handle.db.select().from(schema.seasons).all()).toEqual([
      { id: 1, name: "Season 1", isActive: true, startedAt: 1_000, endedAt: null },
    ]);
  });

  it("syncs_course_changes_from_map_config_and_deactivates_removed_courses", () => {
    initializeDatabase(
      handle,
      { courses: [course("suzuka"), course("fuji"), course("spa")] },
      1_000,
    );
    initializeDatabase(
      handle,
      {
        courses: [
          course("suzuka", { name: "鈴鹿", laps: 5, record_holder_role_id: "100000000000000999" }),
          course("fuji", { active: false }),
          course("monza"),
        ],
      },
      2_000,
    );

    const rows = handle.db.select().from(schema.courses).orderBy(schema.courses.id).all();
    expect(rows.map((row) => [row.id, row.active])).toEqual([
      ["fuji", false],
      ["monza", true],
      ["spa", false],
      ["suzuka", true],
    ]);
    expect(rows[3]).toEqual({
      id: "suzuka",
      name: "鈴鹿",
      laps: 5,
      active: true,
      recordHolderRoleId: "100000000000000999",
    });
  });
});
