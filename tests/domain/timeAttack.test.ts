import { describe, expect, it } from "vitest";
import {
  findSubmissionObstacle,
  formatLapTime,
  normalizeYouTubeUrl,
  parseLapTime,
} from "../../src/domain/index.js";

const VIDEO = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

describe("time_attack_input", () => {
  it("normalizes_lap_times_to_milliseconds", () => {
    expect(parseLapTime("1:54.321")).toBe(114_321);
    expect(parseLapTime(" 0:59.007 ")).toBe(59_007);
    expect(parseLapTime("59.007")).toBe(59_007);
    expect(parseLapTime("12:00.000")).toBe(720_000);
  });

  it("rejects_lap_times_in_any_other_format", () => {
    for (const input of [
      "",
      "1:54",
      "1:54.32",
      "1:54.3210",
      "1:60.000",
      "1:5.321",
      "-1:54.321",
      "0:00.000",
      "1:54,321",
      "abc",
    ]) {
      expect(parseLapTime(input), input).toBeNull();
    }
  });

  it("formats_milliseconds_as_a_lap_time", () => {
    expect(formatLapTime(114_321)).toBe("1:54.321");
    expect(formatLapTime(59_007)).toBe("0:59.007");
    expect(formatLapTime(720_000)).toBe("12:00.000");
  });

  it("accepts_every_kind_of_youtube_video_link", () => {
    for (const input of [
      VIDEO,
      "https://youtube.com/watch?v=dQw4w9WgXcQ&list=abc",
      "https://m.youtube.com/watch?feature=share&v=dQw4w9WgXcQ",
      "https://youtu.be/dQw4w9WgXcQ?si=abc",
      "https://www.youtube.com/shorts/dQw4w9WgXcQ",
      " https://www.youtube.com/live/dQw4w9WgXcQ ",
    ]) {
      expect(normalizeYouTubeUrl(input), input).toBe(VIDEO);
    }
    expect(normalizeYouTubeUrl("https://youtu.be/dQw4w9WgXcQ?t=1m5s")).toBe(`${VIDEO}&t=1m5s`);
  });

  it("rejects_links_that_are_not_youtube_videos", () => {
    for (const input of [
      "",
      "dQw4w9WgXcQ",
      "https://example.com/watch?v=dQw4w9WgXcQ",
      "https://youtube.com.example.com/watch?v=dQw4w9WgXcQ",
      "https://www.youtube.com/@channel",
      "https://www.youtube.com/watch?v=short",
      "https://youtu.be/",
      "ftp://youtu.be/dQw4w9WgXcQ",
    ]) {
      expect(normalizeYouTubeUrl(input), input).toBeNull();
    }
  });
});

describe("time_attack_eligibility", () => {
  const candidate = {
    penaltyLevel: 0,
    hasPending: false,
    bestApprovedMs: null,
    timeMs: 100_000,
  } as const;

  it("requires_a_time_strictly_faster_than_the_approved_best", () => {
    expect(findSubmissionObstacle(candidate)).toBeNull();
    expect(findSubmissionObstacle({ ...candidate, bestApprovedMs: 100_001 })).toBeNull();
    expect(findSubmissionObstacle({ ...candidate, bestApprovedMs: 100_000 })).toBe("not_faster");
    expect(findSubmissionObstacle({ ...candidate, bestApprovedMs: 99_999 })).toBe("not_faster");
  });

  it("blocks_a_second_pending_submission_and_only_penalty_level_5", () => {
    expect(findSubmissionObstacle({ ...candidate, hasPending: true })).toBe("already_pending");
    expect(findSubmissionObstacle({ ...candidate, penaltyLevel: 4 })).toBeNull();
    expect(findSubmissionObstacle({ ...candidate, penaltyLevel: 5 })).toBe("banned");
  });
});
