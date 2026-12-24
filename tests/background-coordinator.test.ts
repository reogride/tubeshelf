import { describe, expect, it } from "vitest";
import { createBackgroundCoordinator } from "../src/background/coordinator";
import { createBackgroundStore } from "../src/background/storage-store";
import { createDefaultState } from "../src/domain";
import {
  type BackgroundRuntimePort,
  createInMemoryStorageArea,
  type ExtensionTabInfo,
  t,
} from "../src/shared";

interface FakeRuntimeHarness {
  runtime: BackgroundRuntimePort;
  tabs: ExtensionTabInfo[];
  sentTabMessages: Array<{ tabId: number; message: unknown }>;
  focusedWindows: number[];
  setTabMessageHandler: (
    handler: (tabId: number, message: unknown) => unknown,
  ) => void;
}

function createFakeBackgroundRuntime(
  initialTabs: ExtensionTabInfo[] = [],
): FakeRuntimeHarness {
  const local = createInMemoryStorageArea();
  const session = createInMemoryStorageArea();
  const tabs: ExtensionTabInfo[] = initialTabs.map((tab) => ({ ...tab }));
  const sentTabMessages: Array<{ tabId: number; message: unknown }> = [];
  const focusedWindows: number[] = [];
  let nextTabId = 100;
  let tabMessageHandler: (tabId: number, message: unknown) => unknown = () =>
    undefined;

  const runtime: BackgroundRuntimePort = {
    storage: { local, session },
    runtime: {
      getURL: (p: string) => `moz-extension://test-uuid/${p}`,
      onInstalled: () => {},
      onMessage: () => () => {},
    },
    tabs: {
      async query(queryInfo) {
        if (queryInfo.url?.endsWith("*")) {
          const prefix = queryInfo.url.slice(0, -1);
          return tabs.filter((tab) => tab.url?.startsWith(prefix));
        }
        if (queryInfo.active) {
          return tabs.slice(0, 1);
        }
        return [...tabs];
      },
      async update(tabId, props) {
        const target = tabs.find((tab) => tab.id === tabId);
        if (target && props.url !== undefined) {
          target.url = props.url;
        }
        return target;
      },
      async create(props) {
        const created: ExtensionTabInfo = {
          id: nextTabId,
          url: props.url,
          windowId: 1,
        };
        nextTabId += 1;
        tabs.unshift(created);
        return created;
      },
      async sendMessage(tabId, message) {
        sentTabMessages.push({ tabId, message });
        return tabMessageHandler(tabId, message);
      },
      onUpdated: () => () => {},
      onRemoved: () => () => {},
    },
    windows: {
      async update(windowId) {
        focusedWindows.push(windowId);
      },
    },
    commands: {
      onCommand: () => () => {},
    },
  };

  return {
    runtime,
    tabs,
    sentTabMessages,
    focusedWindows,
    setTabMessageHandler: (handler) => {
      tabMessageHandler = handler;
    },
  };
}

describe("background coordinator and serialized store", () => {
  it("initializes default state idempotently and rejects invalid messages", async () => {
    const harness = createFakeBackgroundRuntime();
    const coordinator = createBackgroundCoordinator({
      runtime: harness.runtime,
      now: () => new Date("2026-12-08T12:00:00.000Z"),
    });

    await coordinator.handleInstalled();
    await coordinator.handleInstalled();

    const stateRes = await coordinator.handleMessage({
      type: "TUBESHELF_GET_STATE",
    });
    expect(stateRes).toEqual({
      ok: true,
      type: "TUBESHELF_GET_STATE",
      state: createDefaultState(),
    });

    const invalidRes = await coordinator.handleMessage({ type: "BAD_MSG" });
    expect(invalidRes).toEqual({
      ok: false,
      error: t("errInvalidRuntimeMessage"),
    });
  });

  it("serializes concurrent state mutations and rolls back partial updateCategory failures", async () => {
    const harness = createFakeBackgroundRuntime();
    const coordinator = createBackgroundCoordinator({
      runtime: harness.runtime,
      now: () => new Date("2026-12-08T12:00:00.000Z"),
    });

    await coordinator.handleInstalled();

    const [catA, catB, catC] = await Promise.all([
      coordinator.handleMessage({
        type: "TUBESHELF_CREATE_CATEGORY",
        name: "Alpha",
      }),
      coordinator.handleMessage({
        type: "TUBESHELF_CREATE_CATEGORY",
        name: "Beta",
      }),
      coordinator.handleMessage({
        type: "TUBESHELF_CREATE_CATEGORY",
        name: "Gamma",
      }),
    ]);

    expect(catA.ok && catB.ok && catC.ok).toBe(true);

    const afterCreate = await coordinator.handleMessage({
      type: "TUBESHELF_GET_STATE",
    });
    expect(afterCreate.ok).toBe(true);
    if (
      !afterCreate.ok ||
      afterCreate.type !== "TUBESHELF_GET_STATE" ||
      !afterCreate.state.categories[0]
    ) {
      throw new Error("Expected 3 categories");
    }
    expect(afterCreate.state.categories.map((c) => c.name)).toEqual([
      "Alpha",
      "Beta",
      "Gamma",
    ]);

    const firstCatId = afterCreate.state.categories[0].id;

    // Invalid color after valid name must fail atomically without renaming
    const badUpdate = await coordinator.handleMessage({
      type: "TUBESHELF_UPDATE_CATEGORY",
      categoryId: firstCatId,
      name: "Renamed Alpha",
      color: "not-hex",
    });
    expect(badUpdate).toEqual({
      ok: false,
      error: t("errInvalidCategoryColor"),
    });

    const afterFailedUpdate = await coordinator.handleMessage({
      type: "TUBESHELF_GET_STATE",
    });
    if (
      !afterFailedUpdate.ok ||
      afterFailedUpdate.type !== "TUBESHELF_GET_STATE"
    ) {
      throw new Error("Expected state");
    }
    expect(afterFailedUpdate.state.categories[0]?.name).toBe("Alpha");

    const upsertRes = await coordinator.handleMessage({
      type: "TUBESHELF_UPSERT_CHANNEL",
      channel: {
        id: "UC_alpha_001",
        name: "Alpha Channel",
        handle: "@alpha",
        url: "https://www.youtube.com/@alpha",
        avatarUrl: "",
      },
      nowIso: "2026-12-08T12:00:00.000Z",
    });
    expect(upsertRes.ok).toBe(true);

    const bulkAssign = await coordinator.handleMessage({
      type: "TUBESHELF_BULK_ASSIGN_CATEGORY",
      channelIds: ["UC_alpha_001"],
      categoryId: firstCatId,
      mode: "add",
    });
    expect(bulkAssign.ok).toBe(true);
    if (bulkAssign.ok && bulkAssign.type === "TUBESHELF_BULK_ASSIGN_CATEGORY") {
      expect(bulkAssign.affectedCount).toBe(1);
    }

    const bulkFav = await coordinator.handleMessage({
      type: "TUBESHELF_BULK_SET_FAVORITE",
      channelIds: ["UC_alpha_001"],
      favorite: true,
    });
    expect(bulkFav.ok).toBe(true);
    if (bulkFav.ok && bulkFav.type === "TUBESHELF_BULK_SET_FAVORITE") {
      expect(bulkFav.affectedCount).toBe(1);
      expect(bulkFav.state.channels[0]?.favorite).toBe(true);
    }

    const exportRes = await coordinator.handleMessage({
      type: "TUBESHELF_EXPORT_BACKUP",
    });
    expect(exportRes.ok).toBe(true);
    if (exportRes.ok && exportRes.type === "TUBESHELF_EXPORT_BACKUP") {
      expect(exportRes.filename).toBe("tubeshelf-backup-2026-12-08.json");
    }

    const badImport = await coordinator.handleMessage({
      type: "TUBESHELF_IMPORT_BACKUP",
      rawJson: "{invalid",
      mode: "merge",
    });
    expect(badImport.ok).toBe(false);
    if (!badImport.ok) {
      expect(badImport.error).toContain("JSON 형식이 올바르지 않습니다");
    }
  });

  it("handles log levels, appending, snapshot, and clearing without deadlocking", async () => {
    const harness = createFakeBackgroundRuntime();
    const coordinator = createBackgroundCoordinator({
      runtime: harness.runtime,
      now: () => new Date("2026-12-08T12:00:00.000Z"),
    });

    await coordinator.handleMessage({
      type: "TUBESHELF_SET_LOG_LEVEL",
      logLevel: "WARN",
    });

    await Promise.all([
      coordinator.handleMessage({
        type: "TUBESHELF_APPEND_LOG",
        level: "INFO",
        module: "popup",
        message: "ignored info",
        timestampIso: "2026-12-08T12:00:00.000Z",
      }),
      coordinator.handleMessage({
        type: "TUBESHELF_APPEND_LOG",
        level: "WARN",
        module: "popup",
        message: "kept warning",
        timestampIso: "2026-12-08T12:00:01.000Z",
      }),
      coordinator.handleMessage({
        type: "TUBESHELF_CREATE_CATEGORY",
        name: "Concurrent",
      }),
    ]);

    const logsRes = await coordinator.handleMessage({
      type: "TUBESHELF_GET_LOGS",
    });
    expect(logsRes.ok).toBe(true);
    if (logsRes.ok && logsRes.type === "TUBESHELF_GET_LOGS") {
      expect(logsRes.text).toContain("kept warning");
      expect(logsRes.text).not.toContain("ignored info");
    }

    await coordinator.handleMessage({ type: "TUBESHELF_CLEAR_LOGS" });
    const afterClear = await coordinator.handleMessage({
      type: "TUBESHELF_GET_LOGS",
    });
    if (afterClear.ok && afterClear.type === "TUBESHELF_GET_LOGS") {
      expect(afterClear.text).toBe("");
    }
  });

  it("persists pending sync tabs across navigation, focuses existing manager, and routes collector/commands", async () => {
    const harness = createFakeBackgroundRuntime([
      {
        id: 10,
        url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        title: "Watch",
        windowId: 1,
      },
    ]);
    const store = createBackgroundStore(harness.runtime.storage);
    const coordinator = createBackgroundCoordinator({
      runtime: harness.runtime,
      store,
      now: () => new Date("2026-12-08T12:00:00.000Z"),
    });

    // Trigger sync on YouTube watch tab -> navigates and records tabId 10 in session storage
    const syncStart = await coordinator.handleMessage({
      type: "TUBESHELF_TRIGGER_SYNC",
    });
    expect(syncStart).toEqual({
      ok: true,
      type: "TUBESHELF_TRIGGER_SYNC",
      result: { status: "opened_channels_page", tabId: 10 },
    });
    expect(await store.hasPendingSyncTabId(10)).toBe(true);

    // Non-complete or non-channels update does not trigger sync
    await coordinator.handleTabUpdated(
      10,
      { status: "loading" },
      { id: 10, url: "https://www.youtube.com/feed/channels" },
    );
    expect(harness.sentTabMessages).toHaveLength(0);

    // Complete on /feed/channels triggers sync once and clears session flag
    await coordinator.handleTabUpdated(
      10,
      { status: "complete" },
      { id: 10, url: "https://www.youtube.com/feed/channels" },
    );
    await coordinator.handleTabUpdated(
      10,
      { status: "complete" },
      { id: 10, url: "https://www.youtube.com/feed/channels" },
    );
    expect(harness.sentTabMessages).toEqual([
      { tabId: 10, message: { type: "TUBESHELF_TRIGGER_SYNC" } },
    ]);
    expect(await store.hasPendingSyncTabId(10)).toBe(false);

    // Open manager creates tab once, then focuses existing tab + window
    await coordinator.handleMessage({
      type: "TUBESHELF_OPEN_MANAGER",
      view: "uncat",
    });
    expect(harness.tabs[0]?.url).toBe(
      "moz-extension://test-uuid/manager/index.html?view=uncat",
    );
    const managerTabCount = harness.tabs.length;

    await coordinator.handleMessage({
      type: "TUBESHELF_OPEN_MANAGER",
      view: "fav",
    });
    expect(harness.tabs).toHaveLength(managerTabCount);
    expect(harness.tabs[0]?.url).toBe(
      "moz-extension://test-uuid/manager/index.html?view=fav",
    );
    expect(harness.focusedWindows).toEqual([1]);

    await coordinator.handleMessage({
      type: "TUBESHELF_OPEN_MANAGER",
      view: "settings",
    });
    expect(harness.tabs).toHaveLength(managerTabCount);
    expect(harness.tabs[0]?.url).toBe(
      "moz-extension://test-uuid/manager/index.html?view=settings",
    );
    expect(harness.focusedWindows).toEqual([1, 1]);

    // Unsupported active tab returns unsupported collector snapshot
    const collectUnsupported = await coordinator.handleMessage({
      type: "TUBESHELF_COLLECT_PAGE_VIDEOS",
    });
    expect(collectUnsupported).toEqual({
      ok: true,
      type: "TUBESHELF_COLLECT_PAGE_VIDEOS",
      snapshot: {
        pageKind: "unsupported",
        pageUrl: "moz-extension://test-uuid/manager/index.html?view=settings",
        pageTitle: "",
        videos: [],
        isAutoLoading: false,
        autoLoadTarget: null,
      },
    });

    // Supported YouTube /videos tab forwards collect request & toggles launcher via command
    harness.tabs.unshift({
      id: 20,
      url: "https://www.youtube.com/@alpha/videos",
      title: "Alpha",
      windowId: 2,
    });
    harness.setTabMessageHandler((_tabId, msg) => {
      if (
        typeof msg === "object" &&
        msg !== null &&
        Reflect.get(msg, "type") === "TUBESHELF_COLLECT_PAGE_VIDEOS"
      ) {
        return {
          ok: true,
          type: "TUBESHELF_COLLECT_PAGE_VIDEOS",
          snapshot: {
            pageKind: "channel_videos",
            pageUrl: "https://www.youtube.com/@alpha/videos",
            pageTitle: "Alpha",
            videos: [],
            isAutoLoading: false,
            autoLoadTarget: null,
          },
        };
      }
      return undefined;
    });

    const collectOk = await coordinator.handleMessage({
      type: "TUBESHELF_COLLECT_PAGE_VIDEOS",
    });
    expect(collectOk.ok).toBe(true);

    await coordinator.handleCommand("open-quick-launcher");
    expect(harness.sentTabMessages.at(-1)).toEqual({
      tabId: 20,
      message: { type: "TUBESHELF_TOGGLE_LAUNCHER" },
    });

    // handleTabRemoved cleans up pending sync tab ID
    await store.addPendingSyncTabId(99);
    await coordinator.handleTabRemoved(99);
    expect(await store.hasPendingSyncTabId(99)).toBe(false);
  });
});
