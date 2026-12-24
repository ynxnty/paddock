import { describe, expect, it } from "vitest";
import { decodeCustomId, encodeCustomId } from "../../src/discord/index.js";

describe("stateless_custom_id", () => {
  it("round_trips_domain_action_id_and_arg", () => {
    const encoded = encodeCustomId({
      domain: "history",
      action: "page",
      id: "42",
      arg: "2",
    });
    expect(encoded).toBe("history:page:42:2");
    expect(decodeCustomId(encoded)).toEqual({
      domain: "history",
      action: "page",
      id: "42",
      arg: "2",
    });
  });

  it("rejects_malformed_custom_ids", () => {
    expect(decodeCustomId("invalid")).toBeNull();
    expect(decodeCustomId("a:b:c:d:e")).toBeNull();
    expect(() => encodeCustomId({ domain: "bad:seg", action: "join" })).toThrow();
  });
});
