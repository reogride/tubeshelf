import { describe, expect, it } from "vitest";
import { createDefaultState, reconcileSubscriptions } from "../src/domain";
import {
  copyChannelLatestRssLinks,
  createTubeShelfStateStore,
  formatSyncTriggerNotice,
  openManagerDashboard,
  type RuntimeMessage,
  t,
} from "../src/shared";

describe("shared state store and unified workflows", () => {
  it("commits state mutations through TubeShelfStateStore and notifies subscribers with change source", async () => {
    const initialState = reconcileSubscriptions(
      createDefaultState(),
      [
        {
          id: "UC_store_001",
          name: "Store Channel",
          handle: "@store",
          url: "https://www.youtube.com/@store",
          avatarUrl: "",
        },
      ],
      "2026-12-08T00:00:00.000Z",
    ).nextState;

    const events: Array<{ fav: boolean; source: string | undefined }> = [];
    const store = createTubeShelfStateStore({
      addStorageListener: () => {},
      removeStorageListener: () => {},
      transport: async (message) => {
        if (message.type === "TUBESHELF_GET_STATE") {
          return {
            ok: true,
            type: "TUBESHELF_GET_STATE",
            state: initialState,
          };
        }
        if (message.type === "TUBESHELF_TOGGLE_FAVORITE") {
          if (message.channelId === "UC_missing") {
            return { ok: false, error: t("errChannelNotFound") };
          }
          const toggled = {
            ...initialState,
            channels: initialState.channels.map((ch) => ({
              ...ch,
              favorite: true,
            })),
          };
          return {
            ok: true,
            type: "TUBESHELF_TOGGLE_FAVORITE",
            state: toggled,
          };
        }
        return { ok: false, error: "Unhandled" };
      },
    });

    store.subscribe((state, meta) => {
      events.push({
        fav: state.channels[0]?.favorite ?? false,
        source: meta?.source,
      });
    });

    await store.start();
    expect(events).toEqual([{ fav: false, source: "initial" }]);

    const failed = await store.commitStateMessage(
      { type: "TUBESHELF_TOGGLE_FAVORITE", channelId: "UC_missing" },
      "errToggleFavorite",
    );
    expect(failed).toEqual({ ok: false, error: t("errChannelNotFound") });
    expect(events).toHaveLength(1);

    const succeeded = await store.commitStateMessage(
      { type: "TUBESHELF_TOGGLE_FAVORITE", channelId: "UC_store_001" },
      "errToggleFavorite",
    );
    expect(succeeded.ok).toBe(true);
    expect(events).toEqual([
      { fav: false, source: "initial" },
      { fav: true, source: "mutation" },
    ]);

    store.dispose();
  });

  it("formats all SyncTriggerResult statuses and skip reasons uniformly", () => {
    expect(
      formatSyncTriggerNotice({
        status: "completed",
        added: 2,
        removed: 1,
        updated: 0,
        total: 10,
      }),
    ).toEqual({
      message: t("syncCompleted", [10, 2, 1]),
      tone: "default",
      completed: true,
    });

    expect(
      formatSyncTriggerNotice({ status: "opened_channels_page", tabId: 5 }),
    ).toEqual({
      message: t("syncStartedInTab"),
      tone: "default",
      completed: false,
    });

    expect(
      formatSyncTriggerNotice({ status: "skipped", reason: "aborted" }),
    ).toEqual({
      message: t("syncAborted"),
      tone: "default",
      completed: false,
    });

    expect(
      formatSyncTriggerNotice({ status: "skipped", reason: "empty_scan" }),
    ).toEqual({
      message: t("syncEmpty"),
      tone: "error",
      completed: false,
    });

    expect(
      formatSyncTriggerNotice({
        status: "skipped",
        reason: "already_running",
      }),
    ).toEqual({
      message: t("syncAlreadyRunning"),
      tone: "default",
      completed: false,
    });

    expect(
      formatSyncTriggerNotice({
        status: "skipped",
        reason: "not_channels_page",
      }),
    ).toEqual({
      message: t("syncRetryOnChannelsPage"),
      tone: "default",
      completed: false,
    });
  });

  it("normalizes and copies latest channel RSS links consistently", async () => {
    const copiedPayloads: string[] = [];

    const okRes = await copyChannelLatestRssLinks({
      channelId: "UC_rss_001",
      excludeShorts: true,
      transport: async () => ({
        ok: true,
        type: "TUBESHELF_FETCH_CHANNEL_RSS",
        channelId: "UC_rss_001",
        videos: [
          {
            videoId: "dQw4w9WgXcQ",
            channelId: "UC_rss_001",
            title: "First",
            url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ&feature=share",
            publishedAt: "2026-12-08T01:00:00.000Z",
            isShort: false,
          },
          {
            videoId: "abc12345678",
            channelId: "UC_rss_001",
            title: "Short",
            url: "https://www.youtube.com/shorts/abc12345678",
            publishedAt: "2026-12-08T02:00:00.000Z",
            isShort: true,
          },
        ],
      }),
      copyText: async (text) => {
        copiedPayloads.push(text);
        return true;
      },
    });
    expect(okRes).toEqual({ ok: true, count: 2 });
    expect(copiedPayloads).toEqual([
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ\nhttps://www.youtube.com/watch?v=abc12345678",
    ]);

    const emptyRes = await copyChannelLatestRssLinks({
      channelId: "UC_rss_001",
      transport: async () => ({
        ok: true,
        type: "TUBESHELF_FETCH_CHANNEL_RSS",
        channelId: "UC_rss_001",
        videos: [],
      }),
      copyText: async () => true,
    });
    expect(emptyRes).toEqual({ ok: false, reason: "empty" });

    const failRes = await copyChannelLatestRssLinks({
      channelId: "UC_rss_001",
      transport: async () => ({
        ok: false,
        error: t("errRssHttpStatus", 503),
      }),
      copyText: async () => true,
    });
    expect(failRes).toEqual({
      ok: false,
      reason: "fetch_failed",
      error: t("errRssHttpStatus", 503),
    });

    const clipboardFailRes = await copyChannelLatestRssLinks({
      channelId: "UC_rss_001",
      transport: async () => ({
        ok: true,
        type: "TUBESHELF_FETCH_CHANNEL_RSS",
        channelId: "UC_rss_001",
        videos: [
          {
            videoId: "dQw4w9WgXcQ",
            channelId: "UC_rss_001",
            title: "First",
            url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            publishedAt: "2026-12-08T01:00:00.000Z",
            isShort: false,
          },
        ],
      }),
      copyText: async () => false,
    });
    expect(clipboardFailRes).toEqual({ ok: false, reason: "clipboard_failed" });
  });

  it("routes openManagerDashboard through TUBESHELF_OPEN_MANAGER", async () => {
    const sent: RuntimeMessage[] = [];
    const res = await openManagerDashboard("uncat", async (msg) => {
      sent.push(msg);
      return { ok: true, type: "TUBESHELF_OPEN_MANAGER" };
    });
    expect(res.ok).toBe(true);
    expect(sent).toEqual([{ type: "TUBESHELF_OPEN_MANAGER", view: "uncat" }]);
  });
});
