export interface StorageAreaPort {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

export type StorageChangeRecord = Record<string, { newValue?: unknown }>;
export type StorageChangedHandler = (
  changes: StorageChangeRecord,
  areaName: string,
) => void;

export type RuntimeMessageListener = (
  rawMessage: unknown,
) => Promise<unknown> | unknown | undefined;

export interface ExtensionTabInfo {
  id?: number;
  url?: string;
  title?: string;
  windowId?: number;
}

export interface BackgroundRuntimePort {
  storage: {
    local: StorageAreaPort;
    session: StorageAreaPort;
  };
  runtime: {
    getURL(path: string): string;
    onInstalled(listener: () => void | Promise<void>): void;
    onMessage(listener: RuntimeMessageListener): () => void;
  };
  tabs: {
    query(queryInfo: {
      active?: boolean;
      currentWindow?: boolean;
      url?: string;
    }): Promise<ExtensionTabInfo[]>;
    update(
      tabId: number,
      props: { url?: string; active?: boolean },
    ): Promise<unknown>;
    create(props: { url: string; active?: boolean }): Promise<ExtensionTabInfo>;
    sendMessage(tabId: number, message: unknown): Promise<unknown>;
    onUpdated(
      listener: (
        tabId: number,
        changeInfo: { status?: string },
        tab: ExtensionTabInfo,
      ) => void | Promise<void>,
    ): () => void;
    onRemoved(listener: (tabId: number) => void | Promise<void>): () => void;
  };
  windows: {
    update(windowId: number, props: { focused?: boolean }): Promise<unknown>;
  };
  commands: {
    onCommand(listener: (command: string) => void | Promise<void>): () => void;
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  if (
    (typeof value !== "object" && typeof value !== "function") ||
    value === null
  ) {
    return false;
  }
  return typeof Reflect.get(value, "then") === "function";
}

type WebExtHostKind = "browser" | "chrome";

interface WebExtHost {
  kind: WebExtHostKind;
  namespace: Record<string, unknown>;
}

function getWebExtHost(): WebExtHost | null {
  const browserGlobal: unknown = Reflect.get(globalThis, "browser");
  if (isRecord(browserGlobal)) {
    return { kind: "browser", namespace: browserGlobal };
  }
  const chromeGlobal: unknown = Reflect.get(globalThis, "chrome");
  if (isRecord(chromeGlobal)) {
    return { kind: "chrome", namespace: chromeGlobal };
  }
  return null;
}

function getWebExtNamespace(): Record<string, unknown> | null {
  return getWebExtHost()?.namespace ?? null;
}

function readChromeLastErrorMessage(
  namespace: Record<string, unknown>,
): string | null {
  const runtimeObj = getNestedObject(namespace, "runtime");
  if (!runtimeObj) {
    return null;
  }
  const lastError = Reflect.get(runtimeObj, "lastError");
  if (lastError === undefined || lastError === null) {
    return null;
  }
  if (isRecord(lastError) && typeof lastError.message === "string") {
    const trimmed = lastError.message.trim();
    return trimmed.length > 0 ? trimmed : "Chrome runtime error";
  }
  if (typeof lastError === "string" && lastError.trim().length > 0) {
    return lastError.trim();
  }
  return "Chrome runtime error";
}

function getNestedObject(
  root: Record<string, unknown> | null,
  key: string,
): Record<string, unknown> | null {
  if (!root) {
    return null;
  }
  const value = Reflect.get(root, key);
  return isRecord(value) ? value : null;
}

function hasMethod(
  target: Record<string, unknown> | null,
  methodName: string,
): boolean {
  return (
    target !== null && typeof Reflect.get(target, methodName) === "function"
  );
}

function callSync(
  target: Record<string, unknown> | null,
  methodName: string,
  args: readonly unknown[],
): unknown {
  if (!target) {
    return undefined;
  }
  const fn = Reflect.get(target, methodName);
  if (typeof fn !== "function") {
    return undefined;
  }
  return Reflect.apply(fn, target, [...args]);
}

async function callAsync(
  target: Record<string, unknown> | null,
  methodName: string,
  args: readonly unknown[],
): Promise<unknown> {
  if (!target) {
    return undefined;
  }
  const fn = Reflect.get(target, methodName);
  if (typeof fn !== "function") {
    return undefined;
  }

  const host = getWebExtHost();
  if (!host || host.kind === "browser") {
    const result = Reflect.apply(fn, target, [...args]);
    return Promise.resolve(result);
  }

  const chromeNamespace = host.namespace;
  return new Promise<unknown>((resolve, reject) => {
    let settled = false;

    const finishResolve = (value: unknown): void => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(value);
    };

    const finishReject = (reason: unknown): void => {
      if (settled) {
        return;
      }
      settled = true;
      reject(reason instanceof Error ? reason : new Error(String(reason)));
    };

    const callback = (callbackResult: unknown): void => {
      const lastErrorMessage = readChromeLastErrorMessage(chromeNamespace);
      if (lastErrorMessage !== null) {
        finishReject(new Error(lastErrorMessage));
        return;
      }
      finishResolve(callbackResult);
    };

    try {
      const returnValue = Reflect.apply(fn, target, [...args, callback]);
      if (isThenable(returnValue)) {
        void Promise.resolve(returnValue).then(finishResolve, finishReject);
      } else if (returnValue !== undefined) {
        finishResolve(returnValue);
      }
    } catch (error) {
      finishReject(error);
    }
  });
}

function parseExtensionTabInfo(raw: unknown): ExtensionTabInfo {
  if (!isRecord(raw)) {
    return {};
  }
  return {
    id: typeof raw.id === "number" ? raw.id : undefined,
    url: typeof raw.url === "string" ? raw.url : undefined,
    title: typeof raw.title === "string" ? raw.title : undefined,
    windowId: typeof raw.windowId === "number" ? raw.windowId : undefined,
  };
}

function parseStorageChanges(raw: unknown): StorageChangeRecord | null {
  if (!isRecord(raw)) {
    return null;
  }
  const parsed: StorageChangeRecord = {};
  for (const [key, entry] of Object.entries(raw)) {
    if (isRecord(entry)) {
      parsed[key] = { newValue: entry.newValue };
    }
  }
  return parsed;
}

/**
 * Creates an in-memory `StorageAreaPort` for tests or session-storage fallbacks.
 */
export function createInMemoryStorageArea(): StorageAreaPort {
  const data = new Map<string, unknown>();
  return {
    async get(key: string): Promise<Record<string, unknown>> {
      if (!data.has(key)) {
        return {};
      }
      return { [key]: data.get(key) };
    },
    async set(items: Record<string, unknown>): Promise<void> {
      for (const [key, value] of Object.entries(items)) {
        data.set(key, value);
      }
    },
  };
}

const fallbackSessionStorage = createInMemoryStorageArea();

function wrapStorageArea(area: Record<string, unknown>): StorageAreaPort {
  return {
    async get(key: string): Promise<Record<string, unknown>> {
      const result = await callAsync(area, "get", [key]);
      return isRecord(result) ? result : {};
    },
    async set(items: Record<string, unknown>): Promise<void> {
      await callAsync(area, "set", [items]);
    },
  };
}

/**
 * Resolves the active extension local storage area dynamically.
 */
export function getLocalStorageArea(): StorageAreaPort {
  const storageObj = getNestedObject(getWebExtNamespace(), "storage");
  const localObj = getNestedObject(storageObj, "local");
  if (!localObj) {
    return {
      async get(): Promise<Record<string, unknown>> {
        return {};
      },
      async set(): Promise<void> {},
    };
  }
  return wrapStorageArea(localObj);
}

/**
 * Resolves `storage.session` when supported (Chrome MV3 / Firefox 115+), falling back to memory on Firefox 109–114.
 */
export function getSessionStorageArea(): StorageAreaPort {
  const storageObj = getNestedObject(getWebExtNamespace(), "storage");
  const sessionObj = getNestedObject(storageObj, "session");
  if (
    sessionObj &&
    hasMethod(sessionObj, "get") &&
    hasMethod(sessionObj, "set")
  ) {
    return wrapStorageArea(sessionObj);
  }
  return fallbackSessionStorage;
}

/**
 * Subscribes to `storage.onChanged` events and returns an unsubscribe callback.
 */
export function addLocalStorageChangeListener(
  handler: StorageChangedHandler,
): () => void {
  const storageObj = getNestedObject(getWebExtNamespace(), "storage");
  const onChangedObj = getNestedObject(storageObj, "onChanged");
  if (!hasMethod(onChangedObj, "addListener")) {
    return () => {};
  }

  const wrapped = (rawChanges: unknown, rawAreaName: unknown): void => {
    if (typeof rawAreaName !== "string") {
      return;
    }
    const parsedChanges = parseStorageChanges(rawChanges);
    if (parsedChanges) {
      handler(parsedChanges, rawAreaName);
    }
  };

  callSync(onChangedObj, "addListener", [wrapped]);
  return () => {
    callSync(onChangedObj, "removeListener", [wrapped]);
  };
}

/**
 * Checks whether extension runtime messaging is available in the current context.
 */
export function isExtensionRuntimeAvailable(): boolean {
  const runtimeObj = getNestedObject(getWebExtNamespace(), "runtime");
  return hasMethod(runtimeObj, "sendMessage");
}

/**
 * Sends a runtime message via the active `browser` or `chrome` namespace.
 */
export async function sendExtensionMessage(message: unknown): Promise<unknown> {
  const runtimeObj = getNestedObject(getWebExtNamespace(), "runtime");
  if (!hasMethod(runtimeObj, "sendMessage")) {
    return undefined;
  }
  return callAsync(runtimeObj, "sendMessage", [message]);
}

function safeSendResponse(sendFn: unknown, value: unknown): void {
  if (typeof sendFn !== "function") {
    return;
  }
  try {
    Reflect.apply(sendFn, undefined, [value]);
  } catch {
    // Ignore closed channel errors from disconnected extension contexts.
  }
}

/**
 * Registers a cross-browser `runtime.onMessage` handler bridging Firefox Promise and Chrome `sendResponse` semantics.
 */
export function registerExtensionMessageListener(
  handler: RuntimeMessageListener,
): () => void {
  const runtimeObj = getNestedObject(getWebExtNamespace(), "runtime");
  const onMessageObj = getNestedObject(runtimeObj, "onMessage");
  if (!hasMethod(onMessageObj, "addListener")) {
    return () => {};
  }

  const wrapped = (
    rawMessage: unknown,
    _sender: unknown,
    sendResponse?: unknown,
  ): unknown => {
    const hostKind = getWebExtHost()?.kind ?? "chrome";
    const sendFn = typeof sendResponse === "function" ? sendResponse : null;

    let result: unknown;
    try {
      result = handler(rawMessage);
    } catch {
      if (sendFn) {
        safeSendResponse(sendFn, undefined);
        return false;
      }
      return undefined;
    }

    if (result === undefined) {
      return undefined;
    }

    if (hostKind === "browser") {
      if (isThenable(result)) {
        return result;
      }
      if (sendFn) {
        safeSendResponse(sendFn, result);
        return false;
      }
      return Promise.resolve(result);
    }

    if (isThenable(result)) {
      if (sendFn) {
        void Promise.resolve(result).then(
          (resolved) => {
            safeSendResponse(sendFn, resolved);
          },
          () => {
            safeSendResponse(sendFn, undefined);
          },
        );
        return true;
      }
      return result;
    }

    if (sendFn) {
      safeSendResponse(sendFn, result);
      return false;
    }
    return result;
  };

  callSync(onMessageObj, "addListener", [wrapped]);
  return () => {
    callSync(onMessageObj, "removeListener", [wrapped]);
  };
}

/**
 * Resolves a localized string via the extension `i18n.getMessage` port when available.
 */
export function getLocalizedMessage(
  key: string,
  substitutions?: readonly string[],
): string | null {
  const i18nObj = getNestedObject(getWebExtNamespace(), "i18n");
  if (!hasMethod(i18nObj, "getMessage")) {
    return null;
  }
  const args =
    substitutions && substitutions.length > 0
      ? [key, [...substitutions]]
      : [key];
  const result = callSync(i18nObj, "getMessage", args);
  return typeof result === "string" && result.length > 0 ? result : null;
}

/**
 * Returns the active extension UI language code when running in an extension context.
 */
export function getExtensionUiLanguage(): string | null {
  const i18nObj = getNestedObject(getWebExtNamespace(), "i18n");
  if (!hasMethod(i18nObj, "getUILanguage")) {
    return null;
  }
  const result = callSync(i18nObj, "getUILanguage", []);
  return typeof result === "string" && result.trim().length > 0 ? result : null;
}

/**
 * Opens a new active browser tab at the given URL via the extension `tabs` port.
 */
export async function openExtensionTab(url: string): Promise<void> {
  const tabsObj = getNestedObject(getWebExtNamespace(), "tabs");
  if (!hasMethod(tabsObj, "create")) {
    return;
  }
  await callAsync(tabsObj, "create", [{ url, active: true }]);
}

/**
 * Creates a dynamically resolved `BackgroundRuntimePort` adapter for the active browser extension host.
 */
export function createBrowserBackgroundRuntime(): BackgroundRuntimePort {
  return {
    storage: {
      local: {
        get: (key) => getLocalStorageArea().get(key),
        set: (items) => getLocalStorageArea().set(items),
      },
      session: {
        get: (key) => getSessionStorageArea().get(key),
        set: (items) => getSessionStorageArea().set(items),
      },
    },
    runtime: {
      getURL(path: string): string {
        const runtimeObj = getNestedObject(getWebExtNamespace(), "runtime");
        const result = callSync(runtimeObj, "getURL", [path]);
        return typeof result === "string" ? result : path;
      },
      onInstalled(listener: () => void | Promise<void>): void {
        const runtimeObj = getNestedObject(getWebExtNamespace(), "runtime");
        const onInstalledObj = getNestedObject(runtimeObj, "onInstalled");
        if (!hasMethod(onInstalledObj, "addListener")) {
          return;
        }
        const wrapped = (): void => {
          void listener();
        };
        callSync(onInstalledObj, "addListener", [wrapped]);
      },
      onMessage(listener: RuntimeMessageListener): () => void {
        return registerExtensionMessageListener(listener);
      },
    },
    tabs: {
      async query(queryInfo): Promise<ExtensionTabInfo[]> {
        const tabsObj = getNestedObject(getWebExtNamespace(), "tabs");
        const result = await callAsync(tabsObj, "query", [queryInfo]);
        return Array.isArray(result) ? result.map(parseExtensionTabInfo) : [];
      },
      async update(tabId, props): Promise<unknown> {
        const tabsObj = getNestedObject(getWebExtNamespace(), "tabs");
        return callAsync(tabsObj, "update", [tabId, props]);
      },
      async create(props): Promise<ExtensionTabInfo> {
        const tabsObj = getNestedObject(getWebExtNamespace(), "tabs");
        const result = await callAsync(tabsObj, "create", [props]);
        return parseExtensionTabInfo(result);
      },
      async sendMessage(tabId, message): Promise<unknown> {
        const tabsObj = getNestedObject(getWebExtNamespace(), "tabs");
        return callAsync(tabsObj, "sendMessage", [tabId, message]);
      },
      onUpdated(listener): () => void {
        const tabsObj = getNestedObject(getWebExtNamespace(), "tabs");
        const onUpdatedObj = getNestedObject(tabsObj, "onUpdated");
        if (!hasMethod(onUpdatedObj, "addListener")) {
          return () => {};
        }
        const wrapped = (
          rawTabId: unknown,
          rawChangeInfo: unknown,
          rawTab: unknown,
        ): void => {
          if (typeof rawTabId !== "number") {
            return;
          }
          const changeInfo: { status?: string } = isRecord(rawChangeInfo)
            ? {
                status:
                  typeof rawChangeInfo.status === "string"
                    ? rawChangeInfo.status
                    : undefined,
              }
            : {};
          void listener(rawTabId, changeInfo, parseExtensionTabInfo(rawTab));
        };
        callSync(onUpdatedObj, "addListener", [wrapped]);
        return () => {
          callSync(onUpdatedObj, "removeListener", [wrapped]);
        };
      },
      onRemoved(listener): () => void {
        const tabsObj = getNestedObject(getWebExtNamespace(), "tabs");
        const onRemovedObj = getNestedObject(tabsObj, "onRemoved");
        if (!hasMethod(onRemovedObj, "addListener")) {
          return () => {};
        }
        const wrapped = (rawTabId: unknown): void => {
          if (typeof rawTabId === "number") {
            void listener(rawTabId);
          }
        };
        callSync(onRemovedObj, "addListener", [wrapped]);
        return () => {
          callSync(onRemovedObj, "removeListener", [wrapped]);
        };
      },
    },
    windows: {
      async update(windowId, props): Promise<unknown> {
        const windowsObj = getNestedObject(getWebExtNamespace(), "windows");
        return callAsync(windowsObj, "update", [windowId, props]);
      },
    },
    commands: {
      onCommand(listener): () => void {
        const commandsObj = getNestedObject(getWebExtNamespace(), "commands");
        const onCommandObj = getNestedObject(commandsObj, "onCommand");
        if (!hasMethod(onCommandObj, "addListener")) {
          return () => {};
        }
        const wrapped = (rawCommand: unknown): void => {
          if (typeof rawCommand === "string") {
            void listener(rawCommand);
          }
        };
        callSync(onCommandObj, "addListener", [wrapped]);
        return () => {
          callSync(onCommandObj, "removeListener", [wrapped]);
        };
      },
    },
  };
}
