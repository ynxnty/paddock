import { describe, expect, it } from "vitest";
import { findReportObstacle, normalizeVideoUrl } from "../../src/domain/index.js";

const HOUR = 3_600_000;
const COMPLETED_AT = Date.UTC(2027, 0, 1);

describe("report_eligibility", () => {
  const ELIGIBLE = {
    completedAt: COMPLETED_AT,
    participantIds: [1, 2, 3],
    reporterId: 1,
    targetId: 2,
    isDuplicate: false,
    now: COMPLETED_AT + HOUR,
  };
  const obstacle = (changes: Partial<Parameters<typeof findReportObstacle>[0]> = {}) =>
    findReportObstacle({ ...ELIGIBLE, ...changes });

  it("accepts_a_report_until_exactly_48_hours_after_completion", () => {
    expect(obstacle({ now: COMPLETED_AT })).toBeNull();
    expect(obstacle({ now: COMPLETED_AT + 48 * HOUR })).toBeNull();
    expect(obstacle({ now: COMPLETED_AT + 48 * HOUR + 1 })).toBe("expired");
    expect(obstacle({ completedAt: null })).toBe("not_completed");
  });

  it("accepts_only_two_different_participants_and_no_duplicate", () => {
    expect(obstacle({ reporterId: 9 })).toBe("not_participant");
    expect(obstacle({ targetId: 1 })).toBe("self_report");
    expect(obstacle({ targetId: 9 })).toBe("target_not_participant");
    expect(obstacle({ isDuplicate: true })).toBe("duplicate");
  });
});

describe("report_video_url", () => {
  it("accepts_web_links_of_any_site_and_rejects_anything_else", () => {
    expect(normalizeVideoUrl(" https://youtu.be/dQw4w9WgXcQ?t=42 ")).toBe(
      "https://youtu.be/dQw4w9WgXcQ?t=42",
    );
    expect(normalizeVideoUrl("https://x.com/a/status/1")).toBe("https://x.com/a/status/1");
    for (const input of [
      "",
      "動画",
      "youtu.be/abc",
      "javascript:alert(1)",
      "ftp://example.com/v",
    ]) {
      expect(normalizeVideoUrl(input)).toBeNull();
    }
  });

  it("rejects_a_link_too_long_to_show_to_staff", () => {
    const link = (length: number) => `https://example.com/${"a".repeat(length - 20)}`;
    expect(normalizeVideoUrl(link(1024))).toHaveLength(1024);
    expect(normalizeVideoUrl(link(1025))).toBeNull();
    // Each of these characters takes nine once encoded.
    expect(normalizeVideoUrl(`https://example.com/${"動".repeat(200)}`)).toBeNull();
  });
});
