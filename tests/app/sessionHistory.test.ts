import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  findSessionHistory,
  getPlayerStatus,
  registerPlayer,
  turnHistoryPage,
} from "../../src/app/index.js";
import { type DatabaseHandle, saveSessionState } from "../../src/db/index.js";
import { openInitializedDatabase } from "../support/app.js";
import { playSession, startSubmitting } from "../support/sessions.js";

const COURSE = { courseId: "suzuka" };

describe("session_history", () => {
  let handle: DatabaseHandle;

  beforeEach(() => {
    handle = openInitializedDatabase();
    for (const id of ["a", "b", "c", "d"]) {
      registerPlayer(handle, id, id.toUpperCase());
    }
  });
  afterEach(() => {
    handle.sqlite.close();
  });

  /** The Session IDs on every page that the page buttons can reach. */
  const allPages = (playerId: number) =>
    [0, 1, 2, 3, 4].map((index) => {
      const page = turnHistoryPage(handle, playerId, index);
      return page.outcome === "page" ? page.session.id : page.outcome;
    });

  it("lists_the_five_latest_completed_sessions_newest_first", () => {
    // Completed in the order 1, 3, 2, 4, 5, 6.
    for (const completedAt of [1_000, 3_000, 2_000, 4_000, 5_000, 6_000]) {
      playSession(handle, { ...COURSE, finishers: ["a", "b"] }, completedAt);
    }
    expect(findSessionHistory(handle, "a")).toMatchObject({
      outcome: "page",
      pageIndex: 0,
      pageCount: 5,
      session: { id: 6, completedAt: 6_000 },
    });
    expect(allPages(1)).toEqual([6, 5, 4, 2, 3]);
  });

  it("leaves_out_sessions_that_are_not_completed_or_belong_to_others", () => {
    playSession(handle, { ...COURSE, finishers: ["a", "b"] }, 1_000);
    playSession(handle, { ...COURSE, finishers: ["b", "c"] }, 2_000);
    startSubmitting(handle, { ...COURSE, finishers: ["a", "b"] }, 3_000);
    const voided = startSubmitting(handle, { ...COURSE, finishers: ["a", "c"] }, 4_000);
    saveSessionState(handle.db, voided, "CANCELLED", null);

    expect(findSessionHistory(handle, "a")).toMatchObject({ pageCount: 1, session: { id: 1 } });
    expect(findSessionHistory(handle, "c")).toMatchObject({ pageCount: 1, session: { id: 2 } });
  });

  it("shows_the_final_standings_with_dnfs_last_and_the_mmr_of_that_session", () => {
    playSession(handle, { courseId: "spa", finishers: ["d", "b"], dnfs: ["c", "a"] }, 1_000);
    const mmrAfter = (id: string) => getPlayerStatus(handle, id)?.mmr;
    const [a, b, c, d] = ["a", "b", "c", "d"].map(mmrAfter);
    playSession(handle, { courseId: "fuji", finishers: ["a", "b", "c", "d"] }, 2_000);

    expect(turnHistoryPage(handle, 1, 1)).toEqual({
      outcome: "page",
      player: { id: 1, playerId: "P0001", ign: "A" },
      pageIndex: 1,
      pageCount: 2,
      session: {
        id: 1,
        course: { id: "spa", name: "Course spa", laps: 10 },
        completedAt: 1_000,
        standings: [
          entry("P0004", "d", 1, d),
          entry("P0002", "b", 2, b),
          entry("P0001", "a", null, a),
          entry("P0003", "c", null, c),
        ],
      },
    });
    expect(d).toBeGreaterThan(1500);
    expect(a).toBeLessThan(1500);
  });

  it("clamps_pages_outside_the_history", () => {
    playSession(handle, { ...COURSE, finishers: ["a", "b"] }, 1_000);
    playSession(handle, { ...COURSE, finishers: ["a", "b"] }, 2_000);

    expect(turnHistoryPage(handle, 1, 9)).toMatchObject({ pageIndex: 1, session: { id: 1 } });
    expect(turnHistoryPage(handle, 1, -1)).toMatchObject({ pageIndex: 0, session: { id: 2 } });
  });

  it("tells_unregistered_users_from_players_without_sessions", () => {
    expect(findSessionHistory(handle, "nobody")).toEqual({ outcome: "not_registered" });
    expect(turnHistoryPage(handle, 99, 0)).toEqual({ outcome: "not_registered" });
    expect(findSessionHistory(handle, "a")).toEqual({ outcome: "no_sessions" });
  });
});

function entry(playerId: string, discordUserId: string, rank: number | null, after?: number) {
  return {
    playerId,
    discordUserId,
    ign: discordUserId.toUpperCase(),
    rank,
    mmr: { before: 1500, after },
  };
}
