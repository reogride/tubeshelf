import { describe, expect, it } from "vitest";
import {
  appendLogEntry,
  exportLogText,
  formatKstTimestamp,
  formatLogLine,
  getLogUsage,
  getUtf8ByteLength,
  LOG_LEVELS,
  LOG_SLOT_MAX_BYTES,
  type LogStore,
  shouldLog,
} from "../src/domain/log-buffer";

describe("log-buffer", () => {
  it("defines 6 log levels and filters entries by configured level", () => {
    expect(LOG_LEVELS).toEqual([
      "OFF",
      "ERROR",
      "WARN",
      "INFO",
      "DEBUG",
      "TRACE",
    ]);

    expect(shouldLog("OFF", "ERROR")).toBe(false);
    expect(shouldLog("OFF", "TRACE")).toBe(false);

    expect(shouldLog("ERROR", "ERROR")).toBe(true);
    expect(shouldLog("ERROR", "WARN")).toBe(false);

    expect(shouldLog("WARN", "ERROR")).toBe(true);
    expect(shouldLog("WARN", "WARN")).toBe(true);
    expect(shouldLog("WARN", "INFO")).toBe(false);

    expect(shouldLog("INFO", "ERROR")).toBe(true);
    expect(shouldLog("INFO", "WARN")).toBe(true);
    expect(shouldLog("INFO", "INFO")).toBe(true);
    expect(shouldLog("INFO", "DEBUG")).toBe(false);
    expect(shouldLog("INFO", "TRACE")).toBe(false);

    expect(shouldLog("DEBUG", "INFO")).toBe(true);
    expect(shouldLog("DEBUG", "DEBUG")).toBe(true);
    expect(shouldLog("DEBUG", "TRACE")).toBe(false);

    expect(shouldLog("TRACE", "DEBUG")).toBe(true);
    expect(shouldLog("TRACE", "TRACE")).toBe(true);
  });

  it("formats timestamps in Asia/Seoul (KST) regardless of local timezone", () => {
    // 2026-03-01 15:30:45.089 UTC -> 2026-03-02 00:30:45.089 KST (UTC+9)
    const date = new Date("2026-03-01T15:30:45.089Z");
    expect(formatKstTimestamp(date)).toBe("2026-03-02 00:30:45.089 KST");

    const line = formatLogLine({
      date,
      level: "INFO",
      module: "sync",
      message: "Sync complete",
      context: { total: 42 },
    });
    expect(line).toBe(
      '[2026-03-02 00:30:45.089 KST] [INFO] [sync] Sync complete {"total":42}',
    );
  });

  it("rotates active slot to archive when exceeding maxBytes and keeps max 2 slots", () => {
    expect(LOG_SLOT_MAX_BYTES).toBe(1_048_576);

    const maxBytes = 60;
    let store: LogStore = { active: "", archive: "" };

    const line1 = "123456789012345678901234567890"; // 30 bytes
    const line2 = "abcdefghijklmnopqrstuvwxyz1234"; // 30 bytes -> 30 + 1 + 30 = 61 > 60
    const line3 = "한글로그테스트라인입니다123"; // multibyte UTF-8

    store = appendLogEntry(store, line1, maxBytes);
    expect(store).toEqual({ active: line1, archive: "" });

    store = appendLogEntry(store, line2, maxBytes);
    expect(store.archive).toBe(line1);
    expect(store.active).toBe(line2);

    store = appendLogEntry(store, line3, maxBytes);
    expect(store.archive).toBe(line2);
    expect(store.active).toBe(line3);

    expect(exportLogText(store)).toBe(`${line2}\n${line3}`);

    const usage = getLogUsage(store, maxBytes);
    expect(usage.activeBytes).toBe(getUtf8ByteLength(line3));
    expect(usage.archiveBytes).toBe(getUtf8ByteLength(line2));
    expect(usage.maxBytesPerSlot).toBe(maxBytes);
  });

  it("safely truncates an oversized single log line to maxBytes without splitting UTF-8 characters", () => {
    const maxBytes = 10;
    const oversized = "가나다라마바사"; // each Hangul char is 3 bytes in UTF-8
    const store = appendLogEntry(
      { active: "", archive: "" },
      oversized,
      maxBytes,
    );

    expect(getUtf8ByteLength(store.active)).toBeLessThanOrEqual(maxBytes);
    expect(store.active).toBe("가나다"); // 9 bytes
  });

  it("handles empty stores and circular/error contexts safely when formatting and exporting logs", () => {
    expect(exportLogText({ active: "", archive: "" })).toBe("");
    expect(exportLogText({ active: "", archive: "old" })).toBe("old");

    const circular: Record<string, unknown> = { ok: true };
    circular.self = circular;
    const line = formatLogLine({
      date: new Date("2026-03-01T00:00:00.000Z"),
      level: "ERROR",
      module: "bg",
      message: "Failure\nline",
      context: { err: new Error("boom"), circular },
    });

    expect(line).toContain(
      "[2026-03-01 09:00:00.000 KST] [ERROR] [bg] Failure line",
    );
    expect(line).toContain('"message":"boom"');
    expect(line).toContain('"[Circular]"');
  });
});
