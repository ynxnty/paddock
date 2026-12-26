import { describe, expect, it } from "vitest";
import {
  assessSubmission,
  findImageProblem,
  findTableIssues,
  parseStandings,
  rankFinalStandings,
  reviseResult,
  type SubmissionEntry,
} from "../../src/domain/index.js";

const DNF = "DNF";

/** Player 1 has the first result, and so on. The first `approvals` finishers have approved. */
function tableOf(results: (number | null | typeof DNF)[], approvals = 0): SubmissionEntry[] {
  let left = approvals;
  return results.map((result, index) => {
    const isDnf = result === DNF;
    const approves = !isDnf && left-- > 0;
    return {
      playerId: index + 1,
      declaredRank: isDnf ? null : result,
      isDnf,
      approvedAt: approves ? 1 : null,
    };
  });
}

describe("submission_rules", () => {
  it("lists_undeclared_players_and_duplicate_and_missing_ranks", () => {
    expect(findTableIssues(tableOf([2, 2, null, DNF, 5, 5]))).toEqual({
      undeclaredPlayerIds: [3],
      duplicateRanks: [2, 5],
      missingRanks: [1, 3, 4],
    });
    expect(findTableIssues(tableOf([3, 1, 2, DNF]))).toEqual({
      undeclaredPlayerIds: [],
      duplicateRanks: [],
      missingRanks: [],
    });
  });

  it("opens_approval_only_for_a_gapless_table_with_a_proof", () => {
    expect(assessSubmission(tableOf([1, 2, 3, 4]), 1)).toBe("approvable");
    expect(assessSubmission(tableOf([1, 2, 3, DNF]), 1)).toBe("approvable");

    expect(assessSubmission(tableOf([1, 2, 3, 4]), 0)).toBe("incomplete");
    expect(assessSubmission(tableOf([1, 2, 3, null]), 1)).toBe("incomplete");
    expect(assessSubmission(tableOf([1, 2, 2, 4]), 1)).toBe("incomplete");
    expect(assessSubmission(tableOf([1, 2, 4, DNF]), 1)).toBe("incomplete");
    expect(assessSubmission(tableOf([1, 2, 3, null], 3), 1)).toBe("incomplete");
  });

  it("needs_approvals_from_more_than_half_of_all_players", () => {
    const twelve = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, DNF] as const;
    expect(assessSubmission(tableOf([...twelve], 6), 1)).toBe("approvable");
    expect(assessSubmission(tableOf([...twelve], 7), 1)).toBe("approved");
  });

  it("leaves_a_session_to_staff_once_half_of_the_players_are_dnf", () => {
    const withDnfs = (players: number, dnfs: number) =>
      assessSubmission(
        tableOf(
          Array.from({ length: players }, (_, i) => (i < players - dnfs ? i + 1 : DNF)),
          players,
        ),
        1,
      );
    expect(withDnfs(12, 5)).toBe("approved");
    expect(withDnfs(12, 6)).toBe("too_many_dnfs");
    expect(withDnfs(11, 5)).toBe("approved");
    expect(withDnfs(11, 6)).toBe("too_many_dnfs");
  });

  it("voids_every_approval_when_one_result_changes", () => {
    const approved = tableOf([1, 2, 3, DNF], 2);
    expect(reviseResult(approved, 3, { declaredRank: 4, isDnf: false })).toEqual(
      tableOf([1, 2, 4, DNF]),
    );
    expect(reviseResult(approved, 3, { declaredRank: null, isDnf: true })).toEqual(
      tableOf([1, 2, DNF, DNF]),
    );
    expect(reviseResult(approved, 4, { declaredRank: 4, isDnf: false })).toEqual(
      tableOf([1, 2, 3, 4]),
    );
    expect(reviseResult(approved, 3, { declaredRank: 3, isDnf: false })).toBeNull();
  });

  it("puts_every_dnf_in_the_same_last_place", () => {
    expect(rankFinalStandings(tableOf([2, DNF, 1, DNF])).map(({ rank }) => rank)).toEqual([
      2, 3, 1, 3,
    ]);
    expect(() => rankFinalStandings(tableOf([1, 1]))).toThrow();
  });

  it("reads_a_final_table_typed_as_player_ids_in_finishing_order", () => {
    const table = [
      { playerId: 3, declaredRank: 1, isDnf: false, approvedAt: null },
      { playerId: 1, declaredRank: 2, isDnf: false, approvedAt: null },
      { playerId: 2, declaredRank: null, isDnf: true, approvedAt: null },
      { playerId: 4, declaredRank: null, isDnf: true, approvedAt: null },
    ];
    for (const input of [
      "P0003 P0001 DNF P0002 P0004",
      " p0003, p0001\ndnf: p0002、p0004 ",
      "Ｐ０００３　Ｐ０００１　ＤＮＦ　Ｐ０００２　Ｐ０００４",
    ]) {
      expect(parseStandings(input, [1, 2, 3, 4])).toEqual({ table });
    }
    expect(parseStandings("P0002 P0001", [1, 2])).toMatchObject({
      table: [{ playerId: 2 }, { playerId: 1 }],
    });
  });

  it("lists_everything_that_is_wrong_with_a_typed_table", () => {
    expect(parseStandings("P0001 bob P0001 P0009 DNF P0002 DNF", [1, 2, 3])).toEqual({
      problems: {
        unreadable: ["bob", "DNF"],
        strangerPlayerIds: [9],
        repeatedPlayerIds: [1],
        missingPlayerIds: [3],
        hasFinishers: true,
      },
    });
    expect(parseStandings("DNF P0001 P0002", [1, 2])).toMatchObject({
      problems: { missingPlayerIds: [], hasFinishers: false },
    });
    expect(parseStandings("", [1])).toMatchObject({ problems: { missingPlayerIds: [1] } });
  });

  it("accepts_only_images_whose_type_and_extension_agree_and_that_the_bot_can_upload", () => {
    const image = { url: "https://cdn.example/x", bytes: 10 * 1024 * 1024 };
    const accepts = (fileName: string, contentType: string | null) =>
      findImageProblem({ ...image, fileName, contentType }) === null;
    expect(accepts("Result.PNG", "image/png")).toBe(true);
    expect(accepts("photo.jpeg", "image/jpeg")).toBe(true);
    expect(accepts("photo.webp", "image/webp; charset=binary")).toBe(true);

    expect(accepts("result.png", "application/pdf")).toBe(false);
    expect(accepts("result.exe", "image/png")).toBe(false);
    expect(accepts("result", "image/png")).toBe(false);
    expect(accepts("result.png", null)).toBe(false);
    expect(accepts("clip.mp4", "video/mp4")).toBe(false);

    const png = { fileName: "result.png", contentType: "image/png" };
    expect(findImageProblem({ ...image, ...png, bytes: image.bytes + 1 })).toBe("image_too_large");
  });
});
