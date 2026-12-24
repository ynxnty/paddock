import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openDatabase, runImmediateTransaction } from "../../src/db/index.js";

describe("sqlite_connection", () => {
  it("enables_wal_busy_timeout_and_foreign_keys", () => {
    const dir = mkdtempSync(join(tmpdir(), "paddock-db-"));
    const dbPath = join(dir, "test.db");
    const { sqlite } = openDatabase(dbPath);
    try {
      expect(sqlite.pragma("journal_mode", { simple: true })).toBe("wal");
      expect(sqlite.pragma("busy_timeout", { simple: true })).toBe(5000);
      expect(sqlite.pragma("foreign_keys", { simple: true })).toBe(1);
    } finally {
      sqlite.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rolls_back_immediate_transaction_on_error", () => {
    const { sqlite } = openDatabase(":memory:");
    try {
      sqlite.exec("CREATE TABLE items (id INTEGER PRIMARY KEY)");
      expect(() =>
        runImmediateTransaction(sqlite, () => {
          sqlite.prepare("INSERT INTO items (id) VALUES (?)").run(1);
          throw new Error("abort");
        }),
      ).toThrow("abort");
      const count = sqlite.prepare("SELECT COUNT(*) as count FROM items").get() as {
        count: number;
      };
      expect(count.count).toBe(0);
    } finally {
      sqlite.close();
    }
  });
});
