import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultState, type TubeShelfState } from "../src/domain";
import {
  createBrowserBackgroundRuntime,
  createInMemoryStorageArea,
  getExtensionUiLanguage,
  getLocalizedMessage,
  getLocalStorageArea,
  getSessionStorageArea,
  isExtensionRuntimeAvailable,
  PENDING_SYNC_TABS_SESSION_KEY,
  RSS_CACHE_STORAGE_KEY,
  registerExtensionMessageListener,
  STATE_STORAGE_KEY,
  sendExtensionMessage,
  subscribeRssCacheChanges,
  subscribeStateChanges,
} from "../src/shared";

describe("extension runtime seam", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("resolves browser and chrome namespaces dynamically without caching", async () => {
    expect(isExtensionRuntimeAvailable()).toBe(false);

    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: async (msg: unknown) => ({ echoed: msg, host: "chrome" }),
      },
      i18n: {
        getMessage: (key: string) => `chrome:${key}`,
        getUILanguage: () => "en-US",
      },
    });

    expect(isExtensionRuntimeAvailable()).toBe(true);
    expect(await sendExtensionMessage({ ping: true })).toEqual({
      echoed: { ping: true },
      host: "chrome",
    });
    expect(getLocalizedMessage("appName")).toBe("chrome:appName");
    expect(getExtensionUiLanguage()).toBe("en-US");

    vi.stubGlobal("browser", {
      runtime: {
        sendMessage: async (msg: unknown) => ({ echoed: msg, host: "firefox" }),
      },
    });
    expect(await sendExtensionMessage({ ping: 2 })).toEqual({
      echoed: { ping: 2 },
      host: "firefox",
    });
  });

  it("bridges Promise and sendResponse semantics in registerExtensionMessageListener", async () => {
    type RawMessageListener = (
      msg: unknown,
      sender: unknown,
      sendResponse?: (res?: unknown) => void,
    ) => unknown;
    const listeners: RawMessageListener[] = [];

    vi.stubGlobal("chrome", {
      runtime: {
        onMessage: {
          addListener: (fn: RawMessageListener) => {
            listeners.push(fn);
          },
          removeListener: (fn: RawMessageListener) => {
            const idx = listeners.indexOf(fn);
            if (idx >= 0) {
              listeners.splice(idx, 1);
            }
          },
        },
      },
    });

    const unsubscribe = registerExtensionMessageListener((raw) => {
      if (raw === "async_ok") {
        return Promise.resolve({ ok: true });
      }
      if (raw === "async_reject") {
        return Promise.reject(new Error("boom"));
      }
      if (raw === "sync_ok") {
        return { sync: true };
      }
      return undefined;
    });

    const listener = listeners[0];
    expect(listener).toBeDefined();
    if (!listener) {
      return;
    }

    const unhandledResponses: unknown[] = [];
    expect(
      listener("other", {}, (res) => unhandledResponses.push(res)),
    ).toBeUndefined();
    expect(unhandledResponses).toEqual([]);

    const syncResponses: unknown[] = [];
    expect(listener("sync_ok", {}, (res) => syncResponses.push(res))).toBe(
      false,
    );
    expect(syncResponses).toEqual([{ sync: true }]);

    const asyncResponses: unknown[] = [];
    const keepChannelOpen = listener("async_ok", {}, (res) =>
      asyncResponses.push(res),
    );
    expect(keepChannelOpen).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(asyncResponses).toEqual([{ ok: true }]);

    const rejectedResponses: unknown[] = [];
    expect(
      listener("async_reject", {}, (res) => rejectedResponses.push(res)),
    ).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(rejectedResponses).toEqual([undefined]);

    unsubscribe();
    expect(listeners).toHaveLength(0);
  });

  it("falls back to in-memory storage when storage.session is absent and uses native session when present", async () => {
    vi.stubGlobal("browser", { storage: { local: {} } });
    const fallback = getSessionStorageArea();
    await fallback.set({ testKey: 42 });
    expect(await fallback.get("testKey")).toEqual({ testKey: 42 });

    const nativeSession = createInMemoryStorageArea();
    vi.stubGlobal("browser", {
      storage: {
        session: nativeSession,
      },
    });
    const session = getSessionStorageArea();
    await session.set({ [PENDING_SYNC_TABS_SESSION_KEY]: [7] });
    expect(await nativeSession.get(PENDING_SYNC_TABS_SESSION_KEY)).toEqual({
      [PENDING_SYNC_TABS_SESSION_KEY]: [7],
    });
  });

  it("subscribes to local state and RSS cache storage changes safely", () => {
    type StorageChangedFn = (
      changes: Record<string, { newValue?: unknown }>,
      area: string,
    ) => void;
    const registeredHandlers: StorageChangedFn[] = [];

    vi.stubGlobal("browser", {
      storage: {
        onChanged: {
          addListener: (fn: StorageChangedFn) => {
            registeredHandlers.push(fn);
          },
          removeListener: (fn: StorageChangedFn) => {
            const idx = registeredHandlers.indexOf(fn);
            if (idx >= 0) {
              registeredHandlers.splice(idx, 1);
            }
          },
        },
      },
    });

    const receivedStates: TubeShelfState[] = [];
    const receivedCounts: number[] = [];
    const unsubState = subscribeStateChanges((state) =>
      receivedStates.push(state),
    );
    const unsubRss = subscribeRssCacheChanges((cache) =>
      receivedCounts.push(Object.keys(cache.entries).length),
    );

    const emitChange = (
      changes: Record<string, { newValue?: unknown }>,
      area: string,
    ): void => {
      for (const handler of [...registeredHandlers]) {
        handler(changes, area);
      }
    };

    const validState = createDefaultState();
    emitChange({ [STATE_STORAGE_KEY]: { newValue: validState } }, "session");
    expect(receivedStates).toHaveLength(0);

    emitChange(
      { [STATE_STORAGE_KEY]: { newValue: { invalid: true } } },
      "local",
    );
    expect(receivedStates).toHaveLength(0);

    emitChange({ [STATE_STORAGE_KEY]: { newValue: validState } }, "local");
    expect(receivedStates).toEqual([validState]);

    emitChange(
      {
        [RSS_CACHE_STORAGE_KEY]: {
          newValue: {
            entries: {
              UC_test_001: {
                channelId: "UC_test_001",
                fetchedAt: "2026-12-08T00:00:00.000Z",
                videos: [],
              },
            },
          },
        },
      },
      "local",
    );
    expect(receivedCounts).toEqual([1]);

    unsubState();
    unsubRss();
    expect(registeredHandlers).toHaveLength(0);
  });

  it("adapts background runtime tabs, windows, and commands cleanly", async () => {
    const updatedCalls: Array<{ tabId: number; url?: string }> = [];
    const focusedWindows: number[] = [];
    const commandHandlers: Array<(command: string) => void> = [];
    const triggeredCommands: string[] = [];

    vi.stubGlobal("chrome", {
      runtime: {
        getURL: (p: string) => `chrome-extension://id/${p}`,
      },
      tabs: {
        query: async () => [
          {
            id: 5,
            url: "chrome-extension://id/manager/index.html",
            windowId: 9,
          },
        ],
        update: async (tabId: number, props: { url?: string }) => {
          updatedCalls.push({ tabId, url: props.url });
        },
      },
      windows: {
        update: async (windowId: number) => {
          focusedWindows.push(windowId);
        },
      },
      commands: {
        onCommand: {
          addListener: (fn: (command: string) => void) => {
            commandHandlers.push(fn);
          },
          removeListener: (fn: (command: string) => void) => {
            const idx = commandHandlers.indexOf(fn);
            if (idx >= 0) {
              commandHandlers.splice(idx, 1);
            }
          },
        },
      },
    });

    const rt = createBrowserBackgroundRuntime();
    const unsubCommand = rt.commands.onCommand((cmd) => {
      triggeredCommands.push(cmd);
    });
    expect(rt.runtime.getURL("manager/index.html")).toBe(
      "chrome-extension://id/manager/index.html",
    );
    const tabs = await rt.tabs.query({ active: true });
    expect(tabs[0]?.id).toBe(5);
    await rt.tabs.update(5, { url: "https://www.youtube.com/feed/channels" });
    await rt.windows.update(9, { focused: true });

    commandHandlers[0]?.("open-quick-launcher");
    expect(triggeredCommands).toEqual(["open-quick-launcher"]);
    unsubCommand();
    expect(commandHandlers).toHaveLength(0);

    expect(updatedCalls).toEqual([
      { tabId: 5, url: "https://www.youtube.com/feed/channels" },
    ]);
    expect(focusedWindows).toEqual([9]);
  });

  it("bridges Chrome callback-style async APIs and rejects on chrome.runtime.lastError", async () => {
    const localData: Record<string, unknown> = {
      [STATE_STORAGE_KEY]: { v: 1 },
    };
    const chromeStub = {
      runtime: {
        lastError: undefined as { message: string } | undefined,
        sendMessage: (msg: unknown, cb: (res: unknown) => void) => {
          setTimeout(() => cb({ ack: msg }), 0);
        },
      },
      storage: {
        local: {
          get: (key: string, cb: (res: Record<string, unknown>) => void) => {
            cb({ [key]: localData[key] });
          },
          set: (items: Record<string, unknown>, cb: () => void) => {
            Object.assign(localData, items);
            cb();
          },
        },
        session: {
          get: (key: string, cb: (res: Record<string, unknown>) => void) => {
            cb({ [key]: [11] });
          },
          set: (_items: Record<string, unknown>, cb: () => void) => {
            chromeStub.runtime.lastError = {
              message: "Session quota exceeded",
            };
            cb();
            chromeStub.runtime.lastError = undefined;
          },
        },
      },
      tabs: {
        query: (_query: unknown, cb: (tabs: unknown[]) => void) => {
          cb([{ id: 3, url: "https://www.youtube.com/" }]);
        },
        sendMessage: (
          tabId: number,
          msg: unknown,
          cb: (res: unknown) => void,
        ) => {
          cb({ tabId, msg });
        },
        create: (props: { url: string }, cb: (tab: unknown) => void) => {
          cb({ id: 9, url: props.url });
        },
        update: (_tabId: number, _props: unknown, cb: () => void) => {
          cb();
        },
      },
      windows: {
        update: (_windowId: number, _props: unknown, cb: () => void) => {
          cb();
        },
      },
    };

    vi.stubGlobal("chrome", chromeStub);

    expect(await getLocalStorageArea().get(STATE_STORAGE_KEY)).toEqual({
      [STATE_STORAGE_KEY]: { v: 1 },
    });
    await getLocalStorageArea().set({ extra: 123 });
    expect(localData.extra).toBe(123);

    expect(await sendExtensionMessage({ ping: "cb" })).toEqual({
      ack: { ping: "cb" },
    });

    const rt = createBrowserBackgroundRuntime();
    expect(await rt.tabs.query({ active: true })).toEqual([
      {
        id: 3,
        url: "https://www.youtube.com/",
        title: undefined,
        windowId: undefined,
      },
    ]);
    expect(await rt.tabs.sendMessage(3, { type: "PING" })).toEqual({
      tabId: 3,
      msg: { type: "PING" },
    });
    expect(
      await rt.tabs.create({ url: "https://www.youtube.com/feed/channels" }),
    ).toMatchObject({ id: 9 });
    await expect(rt.tabs.update(3, { active: true })).resolves.toBeUndefined();
    await expect(
      rt.windows.update(1, { focused: true }),
    ).resolves.toBeUndefined();

    expect(await rt.storage.session.get(PENDING_SYNC_TABS_SESSION_KEY)).toEqual(
      {
        [PENDING_SYNC_TABS_SESSION_KEY]: [11],
      },
    );
    await expect(
      rt.storage.session.set({ [PENDING_SYNC_TABS_SESSION_KEY]: [11, 12] }),
    ).rejects.toThrow("Session quota exceeded");
  });

  it("never passes trailing callbacks to Firefox browser.* APIs and returns native Promises on browser.runtime.onMessage", async () => {
    const queryArgCounts: number[] = [];
    type RawMessageListener = (
      msg: unknown,
      sender: unknown,
      sendResponse?: (res?: unknown) => void,
    ) => unknown;
    const listeners: RawMessageListener[] = [];

    vi.stubGlobal("browser", {
      runtime: {
        onMessage: {
          addListener: (fn: RawMessageListener) => {
            listeners.push(fn);
          },
          removeListener: (fn: RawMessageListener) => {
            const idx = listeners.indexOf(fn);
            if (idx >= 0) {
              listeners.splice(idx, 1);
            }
          },
        },
      },
      tabs: {
        query: async (...args: unknown[]) => {
          queryArgCounts.push(args.length);
          return [{ id: 1, url: "https://www.youtube.com/" }];
        },
      },
    });

    const rt = createBrowserBackgroundRuntime();
    await rt.tabs.query({ active: true });
    expect(queryArgCounts).toEqual([1]);

    const unsub = registerExtensionMessageListener((raw) => {
      if (raw === "async") {
        return Promise.resolve({ ok: true });
      }
      if (raw === "throws") {
        throw new Error("sync boom");
      }
      return { ok: "sync" };
    });

    const sendResponseCalls: unknown[] = [];
    const listener = listeners[0];
    expect(listener).toBeDefined();
    if (!listener) {
      return;
    }

    const promiseResult = listener("async", {}, (res) => {
      sendResponseCalls.push(res);
    });
    expect(promiseResult).toBeInstanceOf(Promise);
    await expect(promiseResult).resolves.toEqual({ ok: true });
    expect(sendResponseCalls).toEqual([]);

    const throwingSendResponse = () => {
      throw new Error("channel closed");
    };
    expect(listener("throws", {}, throwingSendResponse)).toBe(false);
    expect(listener("sync", {}, throwingSendResponse)).toBe(false);

    unsub();
  });
});
