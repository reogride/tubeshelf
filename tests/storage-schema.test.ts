import { describe, expect, it } from "vitest";
import {
  type ChannelRecord,
  createDefaultState,
  exportBackupJson,
  importBackupJson,
  parseState,
  reconcileSubscriptions,
  SCHEMA_VERSION,
  type ScannedChannel,
  type TubeShelfState,
} from "../src/domain/storage-schema";

function makeChannel(
  overrides: Partial<ChannelRecord> & Pick<ChannelRecord, "id" | "name">,
): ChannelRecord {
  return {
    handle: `@${overrides.id.toLowerCase()}`,
    url: `https://www.youtube.com/channel/${overrides.id}`,
    avatarUrl: `https://yt3.googleusercontent.com/${overrides.id}.jpg`,
    favorite: false,
    categoryIds: [],
    addedAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function makeScanned(
  overrides: Partial<ScannedChannel> & Pick<ScannedChannel, "id" | "name">,
): ScannedChannel {
  return {
    handle: `@${overrides.id.toLowerCase()}`,
    url: `https://www.youtube.com/channel/${overrides.id}`,
    avatarUrl: `https://yt3.googleusercontent.com/${overrides.id}.jpg`,
    ...overrides,
  };
}

describe("storage-schema", () => {
  it("creates default state with schemaVersion 1 and INFO log level", () => {
    const state = createDefaultState();

    expect(state).toEqual({
      schemaVersion: SCHEMA_VERSION,
      channels: [],
      categories: [],
      preferences: {
        logLevel: "INFO",
        excludeShortsByDefault: true,
        lastSyncedAt: null,
      },
    });
  });

  it("validates well-formed state and rejects malformed payloads", () => {
    const valid = createDefaultState();
    valid.channels.push(
      makeChannel({
        id: "UC_valid_channel_001",
        name: "Nomad Coders",
        favorite: true,
        categoryIds: ["cat-dev"],
      }),
    );

    const parsedValid = parseState(valid);
    expect(parsedValid.ok).toBe(true);
    if (parsedValid.ok) {
      expect(parsedValid.value.channels).toHaveLength(1);
      expect(parsedValid.value.channels[0]?.id).toBe("UC_valid_channel_001");
    }

    expect(parseState(null).ok).toBe(false);
    expect(parseState([]).ok).toBe(false);
    expect(parseState({ ...valid, schemaVersion: 999 }).ok).toBe(false);
    expect(
      parseState({
        ...valid,
        channels: [{ ...valid.channels[0], id: "@not_uc_id" }],
      }).ok,
    ).toBe(false);
    expect(
      parseState({
        ...valid,
        preferences: { ...valid.preferences, logLevel: "VERBOSE" },
      }).ok,
    ).toBe(false);
    expect(
      parseState({
        ...valid,
        categories: [
          {
            id: "c1",
            name: "Dev",
            color: "#3EA6FF",
            order: "0",
            trackRssToday: true,
          },
        ],
      }).ok,
    ).toBe(false);
  });

  it("skips reconciliation and preserves existing state when scan is empty", () => {
    const existing = createDefaultState();
    existing.channels = [
      makeChannel({
        id: "UC_keep_001",
        name: "Keep Channel",
        favorite: true,
        categoryIds: ["cat-1"],
      }),
    ];
    existing.preferences.lastSyncedAt = "2026-01-01T00:00:00.000Z";

    const result = reconcileSubscriptions(
      existing,
      [],
      "2026-02-01T00:00:00.000Z",
    );

    expect(result.skippedReason).toBe("empty_scan");
    expect(result.added).toBe(0);
    expect(result.removed).toBe(0);
    expect(result.updated).toBe(0);
    expect(result.total).toBe(1);
    expect(result.nextState).toEqual(existing);

    const invalidOnly = reconcileSubscriptions(
      existing,
      [
        {
          id: "@handle_not_uc",
          name: "Invalid",
          handle: "@handle_not_uc",
          url: "https://www.youtube.com/@handle_not_uc",
          avatarUrl: "",
        },
      ],
      "2026-02-01T00:00:00.000Z",
    );
    expect(invalidOnly.skippedReason).toBe("empty_scan");
    expect(invalidOnly.nextState).toEqual(existing);
  });

  it("reconciles additions, updates, immediate removals, and deduplication while preserving favorites and categories", () => {
    const existing: TubeShelfState = {
      schemaVersion: 1,
      channels: [
        makeChannel({
          id: "UC_keep_001",
          name: "Old Name",
          favorite: true,
          categoryIds: ["cat-dev", "cat-ai"],
          addedAt: "2025-12-01T00:00:00.000Z",
          updatedAt: "2025-12-01T00:00:00.000Z",
        }),
        makeChannel({
          id: "UC_unchanged_002",
          name: "Unchanged",
          handle: "@unchanged",
          url: "https://www.youtube.com/@unchanged",
          avatarUrl: "https://yt3.googleusercontent.com/unchanged.jpg",
          favorite: false,
          categoryIds: ["cat-dev"],
          addedAt: "2025-12-02T00:00:00.000Z",
          updatedAt: "2025-12-02T00:00:00.000Z",
        }),
        makeChannel({
          id: "UC_unsubscribed_003",
          name: "Unsubscribed Channel",
        }),
      ],
      categories: [
        {
          id: "cat-dev",
          name: "Dev",
          color: "#3EA6FF",
          order: 0,
          trackRssToday: true,
        },
        {
          id: "cat-ai",
          name: "AI",
          color: "#34D399",
          order: 1,
          trackRssToday: false,
        },
      ],
      preferences: {
        logLevel: "INFO",
        excludeShortsByDefault: true,
        lastSyncedAt: null,
      },
    };

    const scanned: ScannedChannel[] = [
      makeScanned({
        id: "UC_keep_001",
        name: "New Name",
        handle: "@newname",
        url: "https://www.youtube.com/@newname",
        avatarUrl: "https://yt3.googleusercontent.com/new.jpg",
      }),
      // Duplicate ID in scan should be deduplicated cleanly
      makeScanned({
        id: "UC_keep_001",
        name: "New Name",
        handle: "",
        url: "https://www.youtube.com/@newname",
        avatarUrl: "",
      }),
      makeScanned({
        id: "UC_unchanged_002",
        name: "Unchanged",
        handle: "@unchanged",
        url: "https://www.youtube.com/@unchanged",
        avatarUrl: "https://yt3.googleusercontent.com/unchanged.jpg",
      }),
      makeScanned({
        id: "UC_added_004",
        name: "Brand New Channel",
        handle: "@brandnew",
        url: "https://www.youtube.com/@brandnew",
      }),
    ];

    const nowIso = "2026-03-01T12:00:00.000Z";
    const result = reconcileSubscriptions(existing, scanned, nowIso);

    expect(result.skippedReason).toBeUndefined();
    expect(result.added).toBe(1);
    expect(result.removed).toBe(1);
    expect(result.updated).toBe(1);
    expect(result.total).toBe(3);
    expect(result.nextState.preferences.lastSyncedAt).toBe(nowIso);

    const kept = result.nextState.channels.find((c) => c.id === "UC_keep_001");
    expect(kept).toEqual({
      id: "UC_keep_001",
      name: "New Name",
      handle: "@newname",
      url: "https://www.youtube.com/@newname",
      avatarUrl: "https://yt3.googleusercontent.com/new.jpg",
      favorite: true,
      categoryIds: ["cat-dev", "cat-ai"],
      addedAt: "2025-12-01T00:00:00.000Z",
      updatedAt: nowIso,
    });

    const added = result.nextState.channels.find(
      (c) => c.id === "UC_added_004",
    );
    expect(added).toMatchObject({
      id: "UC_added_004",
      name: "Brand New Channel",
      favorite: false,
      categoryIds: [],
      addedAt: nowIso,
      updatedAt: nowIso,
    });

    expect(
      result.nextState.channels.some((c) => c.id === "UC_unsubscribed_003"),
    ).toBe(false);
  });

  it("exports valid JSON and imports with merge vs overwrite modes", () => {
    const current: TubeShelfState = {
      schemaVersion: 1,
      channels: [
        makeChannel({
          id: "UC_existing_001",
          name: "Existing",
          favorite: true,
          categoryIds: ["cat-dev"],
        }),
      ],
      categories: [
        {
          id: "cat-dev",
          name: "Dev",
          color: "#3EA6FF",
          order: 0,
          trackRssToday: true,
        },
      ],
      preferences: {
        logLevel: "DEBUG",
        excludeShortsByDefault: true,
        lastSyncedAt: "2026-01-10T00:00:00.000Z",
      },
    };

    const incoming: TubeShelfState = {
      schemaVersion: 1,
      channels: [
        makeChannel({
          id: "UC_existing_001",
          name: "Existing",
          favorite: false,
          categoryIds: ["cat-ai"],
        }),
        makeChannel({
          id: "UC_imported_002",
          name: "Imported",
          favorite: true,
          categoryIds: ["cat-ai"],
        }),
      ],
      categories: [
        {
          id: "cat-dev",
          name: "Dev Updated",
          color: "#FFFFFF",
          order: 9,
          trackRssToday: false,
        },
        {
          id: "cat-ai",
          name: "AI",
          color: "#34D399",
          order: 1,
          trackRssToday: true,
        },
      ],
      preferences: {
        logLevel: "ERROR",
        excludeShortsByDefault: false,
        lastSyncedAt: "2026-02-10T00:00:00.000Z",
      },
    };

    const rawJson = exportBackupJson(incoming);

    const malformedResult = importBackupJson(current, "{bad json", "merge");
    expect(malformedResult.ok).toBe(false);

    const invalidSchemaResult = importBackupJson(
      current,
      JSON.stringify({ schemaVersion: 2 }),
      "overwrite",
    );
    expect(invalidSchemaResult.ok).toBe(false);

    const merged = importBackupJson(current, rawJson, "merge");
    expect(merged.ok).toBe(true);
    if (merged.ok) {
      expect(merged.value.channels).toHaveLength(2);
      const existingMerged = merged.value.channels.find(
        (c) => c.id === "UC_existing_001",
      );
      expect(existingMerged?.favorite).toBe(true);
      expect(existingMerged?.categoryIds).toEqual(["cat-dev", "cat-ai"]);
      expect(merged.value.categories).toHaveLength(2);
      expect(merged.value.categories[0]?.name).toBe("Dev");
      expect(merged.value.preferences).toEqual(current.preferences);
    }

    const overwritten = importBackupJson(current, rawJson, "overwrite");
    expect(overwritten.ok).toBe(true);
    if (overwritten.ok) {
      expect(overwritten.value).toEqual(incoming);
    }
  });
});
