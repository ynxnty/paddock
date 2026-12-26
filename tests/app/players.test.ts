import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getPlayerStatus, registerPlayer, updatePlayerIgn } from "../../src/app/index.js";
import { type DatabaseHandle, schema } from "../../src/db/index.js";
import { openInitializedDatabase } from "../support/app.js";

const ALICE = "200000000000000001";
const BOB = "200000000000000002";

function readPlayers({ db }: DatabaseHandle) {
  return db
    .select()
    .from(schema.players)
    .innerJoin(
      schema.playerSeasonRatings,
      eq(schema.playerSeasonRatings.playerId, schema.players.id),
    )
    .orderBy(schema.players.id)
    .all()
    .map((row) => ({ ...row.players, ...row.player_season_ratings }));
}

function giveEveryPlayerAHistory({ db }: DatabaseHandle): void {
  db.update(schema.players)
    .set({ penaltyLevel: 5, restrictedUntil: 9_000, queueCooldownUntil: 8_000 })
    .run();
  db.update(schema.playerSeasonRatings)
    .set({ mu: 30, sigma: 5, mmr: 1700, peakMmr: 1750, wins: 3, lastRacedAt: 7_000 })
    .run();
}

describe("player_registration", () => {
  let handle: DatabaseHandle;

  beforeEach(() => {
    handle = openInitializedDatabase();
  });
  afterEach(() => {
    handle.sqlite.close();
  });

  it("issues_sequential_player_ids_and_the_initial_season_rating", () => {
    expect(registerPlayer(handle, ALICE, "  Alice GT  ")).toEqual({
      outcome: "registered",
      playerId: "P0001",
      ign: "Alice GT",
      mmr: 1500,
    });
    expect(registerPlayer(handle, ALICE, "Again")).toMatchObject({ outcome: "already_registered" });
    expect(registerPlayer(handle, BOB, "Bob")).toMatchObject({ playerId: "P0002" });

    expect(getPlayerStatus(handle, ALICE)).toEqual({
      playerId: "P0001",
      ign: "Alice GT",
      mmr: 1500,
      peakMmr: 1500,
      lastRacedAt: null,
      wins: 0,
    });
    expect(handle.db.select().from(schema.playerSeasonRatings).all()[0]).toMatchObject({
      seasonId: 1,
      mu: 25,
      sigma: 25 / 3,
    });
  });

  it("rejects_igns_that_are_empty_too_long_or_contain_mentions", () => {
    const invalid = [
      "",
      "   ",
      "a".repeat(33),
      "<@200000000000000001>",
      "x <@!200000000000000001>",
      "<@&200000000000000001>",
      "<#200000000000000001>",
      "@everyone",
      "hi @here",
      "</status:200000000000000001>",
      "<id:customize>",
    ];
    for (const ign of invalid) {
      expect(registerPlayer(handle, ALICE, ign), ign).toEqual({ outcome: "invalid_ign" });
    }
    expect(getPlayerStatus(handle, ALICE)).toBeUndefined();

    expect(registerPlayer(handle, ALICE, ` ${"a".repeat(32)} `)).toMatchObject({
      outcome: "registered",
      playerId: "P0001",
    });
    expect(registerPlayer(handle, BOB, "🏁".repeat(32))).toMatchObject({ outcome: "registered" });
  });

  it("updates_only_the_ign_and_allows_duplicates", () => {
    registerPlayer(handle, ALICE, "Alice");
    registerPlayer(handle, BOB, "Bob");
    giveEveryPlayerAHistory(handle);
    const before = readPlayers(handle);

    expect(updatePlayerIgn(handle, BOB, " Alice ")).toEqual({
      outcome: "updated",
      playerId: "P0002",
      ign: "Alice",
    });

    expect(readPlayers(handle)).toEqual([before[0], { ...before[1], ign: "Alice" }]);
    expect(updatePlayerIgn(handle, BOB, "@everyone")).toEqual({ outcome: "invalid_ign" });
    expect(updatePlayerIgn(handle, "200000000000000003", "Carol")).toEqual({
      outcome: "not_registered",
    });
    expect(readPlayers(handle)).toEqual([before[0], { ...before[1], ign: "Alice" }]);
  });

  it("keeps_player_id_rating_and_discipline_when_a_rejoining_user_registers_again", () => {
    registerPlayer(handle, ALICE, "Alice");
    giveEveryPlayerAHistory(handle);
    const before = readPlayers(handle);

    // Leaving and rejoining changes nothing but the server membership, so the same ID comes back.
    expect(registerPlayer(handle, ALICE, "Clean Slate")).toEqual({
      outcome: "already_registered",
      playerId: "P0001",
      ign: "Alice",
    });

    expect(readPlayers(handle)).toEqual(before);
    expect(before[0]).toMatchObject({ id: 1, penaltyLevel: 5, restrictedUntil: 9_000, mmr: 1700 });
    expect(() =>
      handle.db
        .insert(schema.players)
        .values({ discordUserId: ALICE, ign: "Second account", createdAt: 0 })
        .run(),
    ).toThrow(/UNIQUE/);
  });
});
