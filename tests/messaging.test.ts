import { describe, expect, it, vi } from "vitest";
import { createDefaultState } from "../src/domain";
import {
  parseRuntimeMessage,
  parseRuntimeResponse,
  requestRuntime,
  sendRuntimeMessage,
  t,
} from "../src/shared";

describe("runtime messaging validation", () => {
  it("parses valid runtime messages and rejects malformed payloads", () => {
    expect(parseRuntimeMessage(null)).toBeNull();
    expect(parseRuntimeMessage({ type: "UNKNOWN_TYPE" })).toBeNull();

    expect(parseRuntimeMessage({ type: "TUBESHELF_TRIGGER_SYNC" })).toEqual({
      type: "TUBESHELF_TRIGGER_SYNC",
    });

    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_IMPORT_BACKUP",
        rawJson: "{}",
        mode: "merge",
      }),
    ).toEqual({
      type: "TUBESHELF_IMPORT_BACKUP",
      rawJson: "{}",
      mode: "merge",
    });

    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_IMPORT_BACKUP",
        rawJson: "{}",
        mode: "invalid",
      }),
    ).toBeNull();

    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_RECONCILE_SYNC",
        scanned: [
          {
            id: "UC_valid_001",
            name: "Channel One",
            handle: "@one",
            url: "https://www.youtube.com/@one",
            avatarUrl: "",
          },
        ],
        nowIso: "2026-03-01T00:00:00.000Z",
      }),
    ).toEqual({
      type: "TUBESHELF_RECONCILE_SYNC",
      scanned: [
        {
          id: "UC_valid_001",
          name: "Channel One",
          handle: "@one",
          url: "https://www.youtube.com/@one",
          avatarUrl: "",
        },
      ],
      nowIso: "2026-03-01T00:00:00.000Z",
    });

    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_RECONCILE_SYNC",
        scanned: [
          {
            id: "invalid_id",
            name: "Bad",
            handle: "",
            url: "",
            avatarUrl: "",
          },
        ],
        nowIso: "2026-03-01T00:00:00.000Z",
      }),
    ).toBeNull();

    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_APPEND_LOG",
        level: "WARN",
        module: "sync",
        message: "Empty scan",
        context: { count: 0 },
        timestampIso: "2026-03-01T00:00:00.000Z",
      }),
    ).toEqual({
      type: "TUBESHELF_APPEND_LOG",
      level: "WARN",
      module: "sync",
      message: "Empty scan",
      context: { count: 0 },
      timestampIso: "2026-03-01T00:00:00.000Z",
    });

    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_APPEND_LOG",
        level: "OFF",
        module: "sync",
        message: "Cannot log at OFF",
        timestampIso: "2026-03-01T00:00:00.000Z",
      }),
    ).toBeNull();

    // Category & favorite messages
    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_TOGGLE_FAVORITE",
        channelId: "UC_valid_001",
      }),
    ).toEqual({
      type: "TUBESHELF_TOGGLE_FAVORITE",
      channelId: "UC_valid_001",
    });
    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_TOGGLE_FAVORITE",
        channelId: "not_uc",
      }),
    ).toBeNull();

    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_SET_CHANNEL_CATEGORIES",
        channelId: "UC_valid_001",
        categoryIds: ["cat_1", "cat_2"],
      }),
    ).toEqual({
      type: "TUBESHELF_SET_CHANNEL_CATEGORIES",
      channelId: "UC_valid_001",
      categoryIds: ["cat_1", "cat_2"],
    });
    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_SET_CHANNEL_CATEGORIES",
        channelId: "UC_valid_001",
        categoryIds: [],
      }),
    ).toEqual({
      type: "TUBESHELF_SET_CHANNEL_CATEGORIES",
      channelId: "UC_valid_001",
      categoryIds: [],
    });
    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_SET_CHANNEL_CATEGORIES",
        channelId: "UC_valid_001",
        categoryIds: [""],
      }),
    ).toBeNull();

    // Bulk assign category & bulk set favorite messages
    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_BULK_ASSIGN_CATEGORY",
        channelIds: ["UC_valid_001", "UC_valid_002"],
        categoryId: "cat_1",
        mode: "add",
      }),
    ).toEqual({
      type: "TUBESHELF_BULK_ASSIGN_CATEGORY",
      channelIds: ["UC_valid_001", "UC_valid_002"],
      categoryId: "cat_1",
      mode: "add",
    });
    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_BULK_ASSIGN_CATEGORY",
        channelIds: ["UC_valid_001"],
        categoryId: "cat_1",
        mode: "remove",
      }),
    ).toEqual({
      type: "TUBESHELF_BULK_ASSIGN_CATEGORY",
      channelIds: ["UC_valid_001"],
      categoryId: "cat_1",
      mode: "remove",
    });
    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_BULK_ASSIGN_CATEGORY",
        channelIds: [],
        categoryId: "cat_1",
        mode: "add",
      }),
    ).toBeNull();
    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_BULK_ASSIGN_CATEGORY",
        channelIds: ["UC_valid_001", 123],
        categoryId: "cat_1",
        mode: "add",
      }),
    ).toBeNull();
    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_BULK_ASSIGN_CATEGORY",
        channelIds: ["UC_valid_001"],
        categoryId: "cat_1",
        mode: "replace",
      }),
    ).toBeNull();
    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_BULK_ASSIGN_CATEGORY",
        channelIds: ["UC_valid_001"],
        categoryId: "",
        mode: "add",
      }),
    ).toBeNull();

    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_BULK_SET_FAVORITE",
        channelIds: ["UC_valid_001", "UC_valid_002"],
        favorite: true,
      }),
    ).toEqual({
      type: "TUBESHELF_BULK_SET_FAVORITE",
      channelIds: ["UC_valid_001", "UC_valid_002"],
      favorite: true,
    });
    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_BULK_SET_FAVORITE",
        channelIds: [],
        favorite: false,
      }),
    ).toBeNull();
    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_BULK_SET_FAVORITE",
        channelIds: ["UC_valid_001", ""],
        favorite: true,
      }),
    ).toBeNull();
    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_BULK_SET_FAVORITE",
        channelIds: ["UC_valid_001"],
        favorite: "yes",
      }),
    ).toBeNull();

    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_CREATE_CATEGORY",
        name: "개발",
        color: "#3EA6FF",
      }),
    ).toEqual({
      type: "TUBESHELF_CREATE_CATEGORY",
      name: "개발",
      color: "#3EA6FF",
    });
    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_CREATE_CATEGORY",
        name: "   ",
      }),
    ).toBeNull();

    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_UPDATE_CATEGORY",
        categoryId: "cat_1",
        name: "AI",
        trackRssToday: true,
      }),
    ).toEqual({
      type: "TUBESHELF_UPDATE_CATEGORY",
      categoryId: "cat_1",
      name: "AI",
      trackRssToday: true,
    });
    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_UPDATE_CATEGORY",
        categoryId: "cat_1",
      }),
    ).toBeNull();
    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_UPDATE_CATEGORY",
        categoryId: "cat_1",
        trackRssToday: "yes",
      }),
    ).toBeNull();

    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_REORDER_CATEGORY",
        categoryId: "cat_1",
        direction: "up",
      }),
    ).toEqual({
      type: "TUBESHELF_REORDER_CATEGORY",
      categoryId: "cat_1",
      direction: "up",
    });
    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_REORDER_CATEGORY",
        categoryId: "cat_1",
        direction: "left",
      }),
    ).toBeNull();

    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_DELETE_CATEGORY",
        categoryId: "cat_1",
      }),
    ).toEqual({
      type: "TUBESHELF_DELETE_CATEGORY",
      categoryId: "cat_1",
    });
    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_DELETE_CATEGORY",
        categoryId: "",
      }),
    ).toBeNull();

    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_UPSERT_CHANNEL",
        channel: {
          id: "UC_valid_001",
          name: "Channel One",
          handle: "@one",
          url: "https://www.youtube.com/@one",
          avatarUrl: "",
        },
        nowIso: "2026-03-01T00:00:00.000Z",
      }),
    ).toEqual({
      type: "TUBESHELF_UPSERT_CHANNEL",
      channel: {
        id: "UC_valid_001",
        name: "Channel One",
        handle: "@one",
        url: "https://www.youtube.com/@one",
        avatarUrl: "",
      },
      nowIso: "2026-03-01T00:00:00.000Z",
    });
    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_UPSERT_CHANNEL",
        channel: {
          id: "invalid",
          name: "Bad",
          handle: "",
          url: "",
          avatarUrl: "",
        },
        nowIso: "2026-03-01T00:00:00.000Z",
      }),
    ).toBeNull();

    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_OPEN_MANAGER",
        view: "uncat",
      }),
    ).toEqual({
      type: "TUBESHELF_OPEN_MANAGER",
      view: "uncat",
    });
    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_OPEN_MANAGER",
        view: "settings",
      }),
    ).toEqual({
      type: "TUBESHELF_OPEN_MANAGER",
      view: "settings",
    });
    expect(parseRuntimeMessage({ type: "TUBESHELF_OPEN_MANAGER" })).toEqual({
      type: "TUBESHELF_OPEN_MANAGER",
    });
    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_OPEN_MANAGER",
        view: "invalid_view",
      }),
    ).toBeNull();

    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_FETCH_CHANNEL_RSS",
        channelId: "UC_valid_001",
        excludeShorts: true,
        forceRefresh: true,
      }),
    ).toEqual({
      type: "TUBESHELF_FETCH_CHANNEL_RSS",
      channelId: "UC_valid_001",
      excludeShorts: true,
      forceRefresh: true,
    });
    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_FETCH_CHANNEL_RSS",
        channelId: "UC_valid_001",
        forceRefresh: "yes",
      }),
    ).toBeNull();
    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_GET_TODAY_RSS",
        forceRefresh: true,
        excludeShorts: false,
      }),
    ).toEqual({
      type: "TUBESHELF_GET_TODAY_RSS",
      forceRefresh: true,
      excludeShorts: false,
    });
    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_GET_TODAY_RSS",
        forceRefresh: "yes",
      }),
    ).toBeNull();
    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_FETCH_CHANNEL_RSS",
        channelId: "invalid_channel",
      }),
    ).toBeNull();
    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_FETCH_CHANNEL_RSS",
        channelId: "UC_valid_001",
        excludeShorts: "yes",
      }),
    ).toBeNull();

    expect(
      parseRuntimeMessage({
        type: "TUBESHELF_COLLECT_PAGE_VIDEOS",
      }),
    ).toEqual({
      type: "TUBESHELF_COLLECT_PAGE_VIDEOS",
    });
  });

  it("parses valid runtime responses and rejects malformed payloads", () => {
    const state = createDefaultState();

    expect(
      parseRuntimeResponse({
        ok: true,
        type: "TUBESHELF_GET_STATE",
        state,
      }),
    ).toEqual({
      ok: true,
      type: "TUBESHELF_GET_STATE",
      state,
    });

    expect(
      parseRuntimeResponse({
        ok: true,
        type: "TUBESHELF_RECONCILE_SYNC",
        added: 2,
        removed: 1,
        updated: 0,
        total: 10,
      }),
    ).toEqual({
      ok: true,
      type: "TUBESHELF_RECONCILE_SYNC",
      added: 2,
      removed: 1,
      updated: 0,
      total: 10,
    });

    expect(
      parseRuntimeResponse({
        ok: false,
        error: "Malformed JSON",
      }),
    ).toEqual({
      ok: false,
      error: "Malformed JSON",
    });

    expect(
      parseRuntimeResponse({
        ok: true,
        type: "TUBESHELF_GET_STATE",
        state: {},
      }),
    ).toBeNull();

    const stateMutationTypes = [
      "TUBESHELF_TOGGLE_FAVORITE",
      "TUBESHELF_SET_CHANNEL_CATEGORIES",
      "TUBESHELF_CREATE_CATEGORY",
      "TUBESHELF_UPDATE_CATEGORY",
      "TUBESHELF_REORDER_CATEGORY",
      "TUBESHELF_DELETE_CATEGORY",
      "TUBESHELF_UPSERT_CHANNEL",
    ] as const;

    expect(
      parseRuntimeResponse({
        ok: true,
        type: "TUBESHELF_OPEN_MANAGER",
      }),
    ).toEqual({
      ok: true,
      type: "TUBESHELF_OPEN_MANAGER",
    });

    expect(
      parseRuntimeResponse({
        ok: true,
        type: "TUBESHELF_FETCH_CHANNEL_RSS",
        channelId: "UC_valid_001",
        videos: [
          {
            videoId: "vid12345",
            channelId: "UC_valid_001",
            title: "Sample Video",
            url: "https://www.youtube.com/watch?v=vid12345",
            publishedAt: "2026-12-07T00:00:00+00:00",
            isShort: false,
          },
        ],
      }),
    ).toEqual({
      ok: true,
      type: "TUBESHELF_FETCH_CHANNEL_RSS",
      channelId: "UC_valid_001",
      videos: [
        {
          videoId: "vid12345",
          channelId: "UC_valid_001",
          title: "Sample Video",
          url: "https://www.youtube.com/watch?v=vid12345",
          publishedAt: "2026-12-07T00:00:00+00:00",
          isShort: false,
        },
      ],
    });
    expect(
      parseRuntimeResponse({
        ok: true,
        type: "TUBESHELF_FETCH_CHANNEL_RSS",
        channelId: "invalid",
        videos: [],
      }),
    ).toBeNull();
    expect(
      parseRuntimeResponse({
        ok: true,
        type: "TUBESHELF_FETCH_CHANNEL_RSS",
        channelId: "UC_valid_001",
        videos: [{ videoId: "bad" }],
      }),
    ).toBeNull();

    for (const type of stateMutationTypes) {
      expect(
        parseRuntimeResponse({
          ok: true,
          type,
          state,
        }),
      ).toEqual({
        ok: true,
        type,
        state,
      });

      expect(
        parseRuntimeResponse({
          ok: true,
          type,
          state: null,
        }),
      ).toBeNull();
    }

    const bulkMutationTypes = [
      "TUBESHELF_BULK_ASSIGN_CATEGORY",
      "TUBESHELF_BULK_SET_FAVORITE",
    ] as const;

    for (const type of bulkMutationTypes) {
      expect(
        parseRuntimeResponse({
          ok: true,
          type,
          state,
          affectedCount: 3,
        }),
      ).toEqual({
        ok: true,
        type,
        state,
        affectedCount: 3,
      });

      expect(
        parseRuntimeResponse({
          ok: true,
          type,
          state,
          affectedCount: "3",
        }),
      ).toBeNull();
    }

    const validSnapshot = {
      pageKind: "results",
      pageUrl: "https://www.youtube.com/results?search_query=ai",
      pageTitle: "ai - YouTube",
      videos: [
        {
          videoId: "dQw4w9WgXcQ",
          title: "Sample Video",
          url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
          channelName: "Test Channel",
          isShort: false,
          isAd: false,
          isLive: false,
        },
      ],
      isAutoLoading: false,
      autoLoadTarget: null,
    };

    expect(
      parseRuntimeResponse({
        ok: true,
        type: "TUBESHELF_COLLECT_PAGE_VIDEOS",
        snapshot: validSnapshot,
      }),
    ).toEqual({
      ok: true,
      type: "TUBESHELF_COLLECT_PAGE_VIDEOS",
      snapshot: validSnapshot,
    });

    expect(
      parseRuntimeResponse({
        ok: true,
        type: "TUBESHELF_COLLECT_PAGE_VIDEOS",
        snapshot: { ...validSnapshot, pageKind: "unknown_kind" },
      }),
    ).toBeNull();
    expect(
      parseRuntimeResponse({
        ok: true,
        type: "TUBESHELF_COLLECT_PAGE_VIDEOS",
        snapshot: {
          ...validSnapshot,
          videos: [{ videoId: "bad", title: "", url: "" }],
        },
      }),
    ).toBeNull();

    const validTodaySummary = {
      kstDate: "2026-12-07",
      fetchedAt: "2026-12-07T04:00:00.000Z",
      channelCounts: { UC_valid_001: 1 },
      categoryCounts: { cat_1: 1 },
      trackedChannelIds: ["UC_valid_001"],
      videos: [
        {
          videoId: "dQw4w9WgXcQ",
          channelId: "UC_valid_001",
          title: "Today KST Video",
          url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
          publishedAt: "2026-12-07T03:00:00.000Z",
          isShort: false,
          channelName: "Test Channel",
          channelHandle: "@test",
          categoryIds: ["cat_1"],
          favorite: true,
        },
      ],
      failedChannelCount: 0,
    };

    expect(
      parseRuntimeResponse({
        ok: true,
        type: "TUBESHELF_GET_TODAY_RSS",
        summary: validTodaySummary,
      }),
    ).toEqual({
      ok: true,
      type: "TUBESHELF_GET_TODAY_RSS",
      summary: validTodaySummary,
    });
    expect(
      parseRuntimeResponse({
        ok: true,
        type: "TUBESHELF_GET_TODAY_RSS",
        summary: { ...validTodaySummary, trackedChannelIds: ["invalid_id"] },
      }),
    ).toBeNull();
  });

  it("returns localized error when sendRuntimeMessage receives an invalid payload", async () => {
    vi.stubGlobal("browser", {
      runtime: {
        sendMessage: async () => ({ invalid: true }),
      },
    });
    const res = await sendRuntimeMessage({ type: "TUBESHELF_GET_STATE" });
    expect(res).toEqual({
      ok: false,
      error: t("errInvalidRuntimeResponse"),
    });
    vi.unstubAllGlobals();
  });

  it("narrows success responses, localizes errors, and catches transport rejections in requestRuntime", async () => {
    const okRes = await requestRuntime(
      { type: "TUBESHELF_GET_STATE" },
      "errLoadState",
      async () => ({
        ok: true,
        type: "TUBESHELF_GET_STATE",
        state: createDefaultState(),
      }),
    );
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.data.state).toEqual(createDefaultState());
    }

    const errRes = await requestRuntime(
      { type: "TUBESHELF_GET_STATE" },
      "errLoadState",
      async () => ({ ok: false, error: "Custom failure" }),
    );
    expect(errRes).toEqual({ ok: false, error: "Custom failure" });

    const mismatchRes = await requestRuntime(
      { type: "TUBESHELF_GET_STATE" },
      "errLoadState",
      async () => ({ ok: true, type: "TUBESHELF_CLEAR_LOGS" }),
    );
    expect(mismatchRes).toEqual({ ok: false, error: t("errLoadState") });

    const rejectedRes = await requestRuntime(
      { type: "TUBESHELF_GET_STATE" },
      "errLoadState",
      async () => {
        throw new Error("Port disconnected");
      },
    );
    expect(rejectedRes).toEqual({ ok: false, error: t("errLoadState") });
  });
});
