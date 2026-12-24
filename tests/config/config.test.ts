import { describe, expect, it } from "vitest";
import { parseEnv, parseMapConfig } from "../../src/config/index.js";

const validEnv = {
  DISCORD_TOKEN: "test-token",
  DISCORD_CLIENT_ID: "100000000000000001",
  DISCORD_GUILD_ID: "100000000000000002",
  QUEUE_CHANNEL_ID: "100000000000000003",
  ROTATION_CHANNEL_ID: "100000000000000004",
  TA_RANKING_CHANNEL_ID: "100000000000000005",
  TA_APPROVAL_CHANNEL_ID: "100000000000000006",
  REPORT_CHANNEL_ID: "100000000000000007",
  PROOF_ARCHIVE_CHANNEL_ID: "100000000000000008",
  ADMIN_LOG_CHANNEL_ID: "100000000000000009",
  NOTIFICATION_CHANNEL_ID: "100000000000000010",
  STAFF_ROLE_ID: "100000000000000011",
};

describe("config_validation", () => {
  it("parses_valid_env_with_defaults", () => {
    const config = parseEnv(validEnv);
    expect(config.SESSION_PLAYER_COUNT).toBe(12);
    expect(config.TA_RANKING_LIMIT).toBe(10);
    expect(config.POLL_INTERVAL_SECONDS).toBe(15);
    expect(config.MAP_CONFIG_PATH).toBe("./map.yml");
  });

  it("rejects_missing_required_env_fields", () => {
    expect(() => parseEnv({})).toThrow();
  });

  it("rejects_duplicate_course_ids_in_map_yaml", () => {
    const duplicateYaml = `
courses:
  - id: "suzuka"
    name: "Suzuka 1"
    laps: 10
    active: true
    record_holder_role_id: "100000000000000101"
  - id: "suzuka"
    name: "Suzuka 2"
    laps: 10
    active: true
    record_holder_role_id: "100000000000000102"
  - id: "fuji"
    name: "Fuji"
    laps: 12
    active: true
    record_holder_role_id: "100000000000000103"
`;
    expect(() => parseMapConfig(duplicateYaml)).toThrow(/Duplicate course ID/);
  });

  it("parses_valid_map_yaml_with_per_course_record_holder_roles", () => {
    const validYaml = `
courses:
  - id: "suzuka"
    name: "鈴鹿サーキット"
    laps: 10
    active: true
    record_holder_role_id: "100000000000000101"
  - id: "fuji"
    name: "富士スピードウェイ"
    laps: 12
    active: true
    record_holder_role_id: "100000000000000102"
  - id: "spa"
    name: "スパ・フランコルシャン"
    laps: 8
    active: false
    record_holder_role_id: "100000000000000103"
`;
    const parsed = parseMapConfig(validYaml);
    expect(parsed.courses).toHaveLength(3);
    expect(parsed.courses[2]?.active).toBe(false);
    expect(parsed.courses[0]?.record_holder_role_id).toBe("100000000000000101");
  });
});
