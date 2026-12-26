import { describe, expect, it } from "vitest";
import {
  drawHost,
  explainCancellation,
  type HostCandidate,
  hasMajority,
  normalizeRoomId,
  selectCourse,
  tallyVotes,
} from "../../src/domain/index.js";

const LOWEST = () => 0;
const HIGHEST = () => 0.999;

const candidate = (playerId: number, changes: Partial<HostCandidate> = {}): HostCandidate => ({
  playerId,
  hostDeclined: false,
  hostVolunteered: false,
  ...changes,
});

describe("session_progress_rules", () => {
  it("draws_the_host_from_volunteers_first_and_never_from_those_who_declined", () => {
    const everyone = [candidate(1), candidate(2), candidate(3)];
    expect([drawHost(everyone, LOWEST), drawHost(everyone, HIGHEST)]).toEqual([1, 3]);

    const oneVolunteer = [candidate(1), candidate(2, { hostVolunteered: true }), candidate(3)];
    expect([drawHost(oneVolunteer, LOWEST), drawHost(oneVolunteer, HIGHEST)]).toEqual([2, 2]);

    const oneLeft = [candidate(1, { hostDeclined: true }), candidate(2)];
    expect([drawHost(oneLeft, LOWEST), drawHost(oneLeft, HIGHEST)]).toEqual([2, 2]);
    expect(drawHost([candidate(1, { hostDeclined: true })], LOWEST)).toBeNull();
  });

  it("selects_the_most_voted_course_and_draws_only_among_ties", () => {
    const courses = ["suzuka", "fuji", "spa"];
    const select = (votes: (string | null)[]) => [
      selectCourse(courses, votes, LOWEST),
      selectCourse(courses, votes, HIGHEST),
    ];
    expect(select(["fuji", "fuji", "spa", null])).toEqual(["fuji", "fuji"]);
    expect(select(["fuji", "spa", null])).toEqual(["fuji", "spa"]);
    expect(select([null, null])).toEqual(["suzuka", "spa"]);
  });

  it("needs_more_than_half_of_those_who_can_vote", () => {
    const needed = (voterCount: number) => tallyVotes(0, voterCount).needed;
    expect([1, 2, 11, 12].map(needed)).toEqual([1, 2, 6, 7]);
    expect(hasMajority(tallyVotes(5, 11))).toBe(false);
    expect(hasMajority(tallyVotes(6, 11))).toBe(true);
  });

  it("accepts_exactly_sixteen_digits_however_they_are_typed", () => {
    expect(normalizeRoomId("1234567890123456")).toBe("1234567890123456");
    expect(normalizeRoomId(" 1234-5678 9012-3456 ")).toBe("1234567890123456");
    expect(normalizeRoomId("１２３４５６７８９０１２３４５６")).toBe("1234567890123456");
    for (const input of ["", "123456789012345", "12345678901234567", "123456789012345a"]) {
      expect(normalizeRoomId(input)).toBeNull();
    }
  });

  it("tells_why_a_session_was_cancelled", () => {
    const reached = { allReady: true, majorityVoted: false, hasHost: true, hasRoom: false };
    expect(explainCancellation({ ...reached, allReady: false, hasHost: false })).toBe(
      "ready_check_timeout",
    );
    expect(explainCancellation({ ...reached, majorityVoted: true })).toBe("majority_vote");
    expect(explainCancellation({ ...reached, hasHost: false })).toBe("no_host");
    expect(explainCancellation(reached)).toBe("room_timeout");
    expect(explainCancellation({ ...reached, hasRoom: true })).toBe("voided");
  });
});
