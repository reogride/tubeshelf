import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import enMessages from "../public/_locales/en/messages.json";
import koMessages from "../public/_locales/ko/messages.json";
import manifestJson from "../public/manifest.json";
import {
  createCategory,
  createDefaultState,
  createInvalidSchemaError,
  createMalformedJsonError,
  createUnsupportedSchemaVersionError,
  importBackupJson,
  parseState,
  upsertChannel,
} from "../src/domain";
import {
  getUiLanguage,
  type I18nKey,
  localizeDomainError,
  localizeError,
  t,
} from "../src/shared";

const LOCALE_KEY_PATTERN = /^[A-Za-z0-9_@]+$/;
const PLACEHOLDER_PATTERN = /\$(\d+)/g;
const MSG_TOKEN_PATTERN = /__MSG_([A-Za-z0-9_@]+)__/g;

function extractPlaceholders(message: string): string[] {
  const found = new Set<string>();
  for (const match of message.matchAll(PLACEHOLDER_PATTERN)) {
    if (match[1]) {
      found.add(`$${match[1]}`);
    }
  }
  return Array.from(found).sort();
}

function collectTsFiles(dir: string): string[] {
  if (!existsSync(dir)) {
    return [];
  }
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      results.push(full);
    }
  }
  return results;
}

describe("i18n completeness, locale parity, and DOM safety", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("maintains strict 1:1 key parity, valid key names, non-empty values, and matching placeholders across ko and en", () => {
    const koEntries: Record<string, { message: string }> = koMessages;
    const enEntries: Record<string, { message: string }> = enMessages;

    const koKeys = Object.keys(koEntries).sort();
    const enKeys = Object.keys(enEntries).sort();

    expect(koKeys.length).toBeGreaterThan(0);
    expect(koKeys).toEqual(enKeys);

    for (const key of koKeys) {
      expect(key).toMatch(LOCALE_KEY_PATTERN);
      const koMsg = koEntries[key]?.message ?? "";
      const enMsg = enEntries[key]?.message ?? "";
      expect(
        koMsg.trim().length,
        `empty ko message for ${key}`,
      ).toBeGreaterThan(0);
      expect(
        enMsg.trim().length,
        `empty en message for ${key}`,
      ).toBeGreaterThan(0);

      expect(
        extractPlaceholders(koMsg),
        `placeholder mismatch for key "${key}"`,
      ).toEqual(extractPlaceholders(enMsg));
    }
  });

  it("resolves every __MSG_*__ manifest placeholder in both ko and en locales", () => {
    const koEntries: Record<string, { message: string }> = koMessages;
    const enEntries: Record<string, { message: string }> = enMessages;
    const serialized = JSON.stringify(manifestJson);

    const tokens = Array.from(serialized.matchAll(MSG_TOKEN_PATTERN));
    expect(tokens.length).toBeGreaterThanOrEqual(4);

    for (const match of tokens) {
      const key = match[1] ?? "";
      expect(koEntries[key]?.message.trim().length ?? 0).toBeGreaterThan(0);
      expect(enEntries[key]?.message.trim().length ?? 0).toBeGreaterThan(0);
    }
  });

  it("falls back to Korean messages and substitutes positional placeholders outside browser.i18n", () => {
    expect(getUiLanguage()).toBe("ko");
    expect(t("todayBadgeLabel", 4)).toBe("오늘 +4");
    expect(t("syncCompleted", [12, 3, 1])).toBe(
      "동기화 완료 · 총 12개 (+3 추가, -1 삭제)",
    );
    expect(t("popupLogUsage", ["10", "20", "1,024"])).toBe(
      "active 10 KB / 1,024 KB · archive 20 KB / 1,024 KB",
    );
  });

  it("delegates to browser.i18n.getMessage and getUILanguage when running inside Firefox", () => {
    const enEntries: Record<string, { message: string }> = enMessages;
    vi.stubGlobal("browser", {
      i18n: {
        getUILanguage: () => "en-US",
        getMessage: (key: string, substitutions?: string[]) => {
          const template = enEntries[key]?.message ?? "";
          if (!template) {
            return "";
          }
          const subs = substitutions ?? [];
          return template.replace(/\$(\d+|\$)/g, (_m, tok: string) => {
            if (tok === "$") return "$";
            const idx = Number.parseInt(tok, 10) - 1;
            return idx >= 0 && idx < subs.length ? (subs[idx] ?? "") : "";
          });
        },
      },
    });

    expect(getUiLanguage()).toBe("en-US");
    expect(t("todayBadgeLabel", 5)).toBe("Today +5");
    expect(t("syncCompleted", [8, 2, 1])).toBe(
      "Sync complete · 8 total (+2 added, -1 removed)",
    );

    const dynamicKey: I18nKey = "errRssHttpStatus";
    expect(localizeError(t("errRssHttpStatus", 503), dynamicKey)).toBe(
      "RSS fetch failed (HTTP 503)",
    );
  });

  it("maps all structured DomainError codes exhaustively in Korean and English", () => {
    const emptyName = createCategory(createDefaultState(), { name: "   " });
    expect(emptyName.ok).toBe(false);
    if (!emptyName.ok) {
      expect(localizeDomainError(emptyName.error)).toBe(
        "카테고리 이름을 입력해 주세요.",
      );
    }

    const badColor = createCategory(createDefaultState(), {
      name: "Work",
      color: "red",
    });
    expect(badColor.ok).toBe(false);
    if (!badColor.ok) {
      expect(localizeDomainError(badColor.error)).toBe(
        "올바른 카테고리 색상이 아닙니다.",
      );
    }

    const badChannel = upsertChannel(
      createDefaultState(),
      { id: "not-uc", name: "Bad", handle: "", url: "", avatarUrl: "" },
      "2026-03-01T00:00:00.000Z",
    );
    expect(badChannel.ok).toBe(false);
    if (!badChannel.ok) {
      expect(localizeDomainError(badChannel.error)).toBe(
        "올바른 유튜브 채널 ID가 아닙니다.",
      );
    }

    const badSchemaVersion = parseState({ schemaVersion: 99 });
    expect(badSchemaVersion.ok).toBe(false);
    if (!badSchemaVersion.ok) {
      expect(localizeDomainError(badSchemaVersion.error)).toBe(
        "지원하지 않는 백업 스키마 버전입니다 (지원 버전: 1).",
      );
    }

    const malformed = importBackupJson(createDefaultState(), "{bad", "merge");
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) {
      expect(localizeDomainError(malformed.error)).toContain(
        "JSON 형식이 올바르지 않습니다:",
      );
    }

    expect(
      localizeDomainError({
        code: "CATEGORY_NOT_FOUND",
        message: "Category not found",
      }),
    ).toBe("카테고리를 찾을 수 없습니다.");
    expect(
      localizeDomainError({
        code: "CHANNEL_NOT_FOUND",
        message: "Channel not found",
      }),
    ).toBe("채널을 찾을 수 없습니다.");
    expect(
      localizeDomainError(
        createInvalidSchemaError("channels must be an array"),
      ),
    ).toBe("백업 파일 구조가 올바르지 않습니다.");

    const enEntries: Record<string, { message: string }> = enMessages;
    vi.stubGlobal("browser", {
      i18n: {
        getUILanguage: () => "en-US",
        getMessage: (key: string, substitutions?: string[]) => {
          const template = enEntries[key]?.message ?? "";
          if (!template) return "";
          const subs = substitutions ?? [];
          return template.replace(/\$(\d+|\$)/g, (_m, tok: string) => {
            if (tok === "$") return "$";
            const idx = Number.parseInt(tok, 10) - 1;
            return idx >= 0 && idx < subs.length ? (subs[idx] ?? "") : "";
          });
        },
      },
    });

    expect(localizeDomainError(createUnsupportedSchemaVersionError(1))).toBe(
      "Unsupported backup schema version (expected 1).",
    );
    expect(localizeDomainError(createMalformedJsonError("bad token"))).toBe(
      "Malformed JSON: bad token",
    );
  });

  it("passes through non-empty localized error text and falls back on empty input", () => {
    expect(localizeError("이미 번역된 오류", "errLoadState")).toBe(
      "이미 번역된 오류",
    );
    expect(localizeError("", "errLoadState")).toBe(
      "상태를 불러오지 못했습니다.",
    );
    expect(localizeError(undefined, "errLoadState")).toBe(
      "상태를 불러오지 못했습니다.",
    );
    expect(localizeError(null, "errLoadState")).toBe(
      "상태를 불러오지 못했습니다.",
    );
  });

  it("never uses innerHTML anywhere in src/", () => {
    const srcDir = path.join(process.cwd(), "src");
    const violations: string[] = [];
    for (const filePath of collectTsFiles(srcDir)) {
      const content = readFileSync(filePath, "utf8");
      if (/\binnerHTML\b/.test(content)) {
        violations.push(path.relative(process.cwd(), filePath));
      }
    }
    expect(violations).toEqual([]);
  });
});
