import {
  type ActiveLogLevel,
  appendLogEntry,
  createDefaultState,
  exportLogText,
  formatLogLine,
  getLogUsage,
  LOG_SLOT_MAX_BYTES,
  type LogStore,
  parseRssTodayCache,
  parseState,
  type RssTodayCache,
  shouldLog,
  type TubeShelfState,
} from "../domain";
import {
  LOG_STORAGE_KEY,
  type Logger,
  type LogSnapshot,
  PENDING_SYNC_TABS_SESSION_KEY,
  RSS_CACHE_STORAGE_KEY,
  STATE_STORAGE_KEY,
  type StorageAreaPort,
} from "../shared";

export type ConditionalUpdateDecision<T> =
  | { commit: true; nextState: TubeShelfState; result: T }
  | { commit: false; result: T };

export interface BackgroundStore {
  hasStoredState(): Promise<boolean>;
  loadState(): Promise<TubeShelfState>;
  saveState(state: TubeShelfState): Promise<void>;
  initializeStateIfMissing(): Promise<boolean>;
  updateState(
    updater: (current: TubeShelfState) => TubeShelfState,
  ): Promise<TubeShelfState>;
  tryUpdateState<T>(
    updater: (current: TubeShelfState) => ConditionalUpdateDecision<T>,
  ): Promise<T>;
  loadRssCache(): Promise<RssTodayCache>;
  saveRssCache(cache: RssTodayCache): Promise<void>;
  updateRssCache(
    updater: (current: RssTodayCache) => RssTodayCache,
  ): Promise<RssTodayCache>;
  loadLogStore(): Promise<LogStore>;
  saveLogStore(store: LogStore): Promise<void>;
  clearLogStore(): Promise<void>;
  appendLogEntry(params: {
    module: string;
    level: ActiveLogLevel;
    message: string;
    context?: Record<string, unknown>;
    timestampIso: string;
  }): Promise<void>;
  getLogSnapshot(): Promise<LogSnapshot>;
  clearLogs(): Promise<void>;
  createLogger(moduleName: string, now?: () => Date): Logger;
  addPendingSyncTabId(tabId: number): Promise<void>;
  hasPendingSyncTabId(tabId: number): Promise<boolean>;
  removePendingSyncTabId(tabId: number): Promise<boolean>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeTabIdArray(raw: unknown): number[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const ids: number[] = [];
  const seen = new Set<number>();
  for (const item of raw) {
    if (typeof item === "number" && Number.isInteger(item) && !seen.has(item)) {
      seen.add(item);
      ids.push(item);
    }
  }
  return ids;
}

/**
 * Creates an isolated background storage store with four independent per-resource serialization queues.
 */
export function createBackgroundStore(storage: {
  local: StorageAreaPort;
  session: StorageAreaPort;
}): BackgroundStore {
  // Keep these four queues strictly independent: appendLogEntry reads loadState() inside logQueue.
  let stateQueue: Promise<unknown> = Promise.resolve();
  let rssCacheQueue: Promise<unknown> = Promise.resolve();
  let logQueue: Promise<unknown> = Promise.resolve();
  let sessionPendingQueue: Promise<unknown> = Promise.resolve();

  function enqueueState<T>(task: () => Promise<T>): Promise<T> {
    const next = stateQueue.then(task);
    stateQueue = next.catch(() => undefined);
    return next;
  }

  function enqueueRssCache<T>(task: () => Promise<T>): Promise<T> {
    const next = rssCacheQueue.then(task);
    rssCacheQueue = next.catch(() => undefined);
    return next;
  }

  function enqueueLog<T>(task: () => Promise<T>): Promise<T> {
    const next = logQueue.then(task);
    logQueue = next.catch(() => undefined);
    return next;
  }

  function enqueueSessionPending<T>(task: () => Promise<T>): Promise<T> {
    const next = sessionPendingQueue.then(task);
    sessionPendingQueue = next.catch(() => undefined);
    return next;
  }

  async function hasStoredState(): Promise<boolean> {
    const result = await storage.local.get(STATE_STORAGE_KEY);
    return isRecord(result) && result[STATE_STORAGE_KEY] !== undefined;
  }

  async function loadState(): Promise<TubeShelfState> {
    const result = await storage.local.get(STATE_STORAGE_KEY);
    if (!isRecord(result) || result[STATE_STORAGE_KEY] === undefined) {
      return createDefaultState();
    }
    const parsed = parseState(result[STATE_STORAGE_KEY]);
    return parsed.ok ? parsed.value : createDefaultState();
  }

  async function saveState(state: TubeShelfState): Promise<void> {
    await storage.local.set({ [STATE_STORAGE_KEY]: state });
  }

  function initializeStateIfMissing(): Promise<boolean> {
    return enqueueState(async () => {
      const exists = await hasStoredState();
      if (!exists) {
        await saveState(createDefaultState());
        return true;
      }
      return false;
    });
  }

  function updateState(
    updater: (current: TubeShelfState) => TubeShelfState,
  ): Promise<TubeShelfState> {
    return enqueueState(async () => {
      const current = await loadState();
      const updated = updater(current);
      await saveState(updated);
      return updated;
    });
  }

  function tryUpdateState<T>(
    updater: (current: TubeShelfState) => ConditionalUpdateDecision<T>,
  ): Promise<T> {
    return enqueueState(async () => {
      const current = await loadState();
      const decision = updater(current);
      if (decision.commit) {
        await saveState(decision.nextState);
      }
      return decision.result;
    });
  }

  async function loadRssCache(): Promise<RssTodayCache> {
    const result = await storage.local.get(RSS_CACHE_STORAGE_KEY);
    if (!isRecord(result) || result[RSS_CACHE_STORAGE_KEY] === undefined) {
      return { entries: {} };
    }
    return parseRssTodayCache(result[RSS_CACHE_STORAGE_KEY]);
  }

  async function saveRssCache(cache: RssTodayCache): Promise<void> {
    await storage.local.set({ [RSS_CACHE_STORAGE_KEY]: cache });
  }

  function updateRssCache(
    updater: (current: RssTodayCache) => RssTodayCache,
  ): Promise<RssTodayCache> {
    return enqueueRssCache(async () => {
      const current = await loadRssCache();
      const updated = updater(current);
      await saveRssCache(updated);
      return updated;
    });
  }

  async function loadLogStore(): Promise<LogStore> {
    const result = await storage.local.get(LOG_STORAGE_KEY);
    if (!isRecord(result)) {
      return { active: "", archive: "" };
    }
    const raw = result[LOG_STORAGE_KEY];
    if (!isRecord(raw)) {
      return { active: "", archive: "" };
    }
    return {
      active: typeof raw.active === "string" ? raw.active : "",
      archive: typeof raw.archive === "string" ? raw.archive : "",
    };
  }

  async function saveLogStore(store: LogStore): Promise<void> {
    await storage.local.set({ [LOG_STORAGE_KEY]: store });
  }

  async function clearLogStore(): Promise<void> {
    await saveLogStore({ active: "", archive: "" });
  }

  function appendLogEntryDirect(params: {
    module: string;
    level: ActiveLogLevel;
    message: string;
    context?: Record<string, unknown>;
    timestampIso: string;
  }): Promise<void> {
    const parsedDate = new Date(params.timestampIso);
    const date = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;

    return enqueueLog(async () => {
      const state = await loadState();
      if (!shouldLog(state.preferences.logLevel, params.level)) {
        return;
      }

      const line = formatLogLine({
        date,
        level: params.level,
        module: params.module,
        message: params.message,
        context: params.context,
      });

      const store = await loadLogStore();
      const nextStore = appendLogEntry(store, line, LOG_SLOT_MAX_BYTES);
      await saveLogStore(nextStore);
    });
  }

  function getLogSnapshot(): Promise<LogSnapshot> {
    return enqueueLog(async () => {
      const store = await loadLogStore();
      const usage = getLogUsage(store, LOG_SLOT_MAX_BYTES);
      return {
        store,
        text: exportLogText(store),
        activeBytes: usage.activeBytes,
        archiveBytes: usage.archiveBytes,
        maxBytesPerSlot: usage.maxBytesPerSlot,
      };
    });
  }

  function clearLogs(): Promise<void> {
    return enqueueLog(() => clearLogStore());
  }

  function createLogger(
    moduleName: string,
    now: () => Date = () => new Date(),
  ): Logger {
    const write = async (
      level: ActiveLogLevel,
      message: string,
      context?: Record<string, unknown>,
    ): Promise<void> => {
      await appendLogEntryDirect({
        module: moduleName,
        level,
        message,
        context,
        timestampIso: now().toISOString(),
      });
    };

    return {
      error: (message, context) => write("ERROR", message, context),
      warn: (message, context) => write("WARN", message, context),
      info: (message, context) => write("INFO", message, context),
      debug: (message, context) => write("DEBUG", message, context),
      trace: (message, context) => write("TRACE", message, context),
    };
  }

  function addPendingSyncTabId(tabId: number): Promise<void> {
    return enqueueSessionPending(async () => {
      const result = await storage.session.get(PENDING_SYNC_TABS_SESSION_KEY);
      const ids = normalizeTabIdArray(result[PENDING_SYNC_TABS_SESSION_KEY]);
      if (!ids.includes(tabId)) {
        ids.push(tabId);
        await storage.session.set({ [PENDING_SYNC_TABS_SESSION_KEY]: ids });
      }
    });
  }

  function hasPendingSyncTabId(tabId: number): Promise<boolean> {
    return enqueueSessionPending(async () => {
      const result = await storage.session.get(PENDING_SYNC_TABS_SESSION_KEY);
      const ids = normalizeTabIdArray(result[PENDING_SYNC_TABS_SESSION_KEY]);
      return ids.includes(tabId);
    });
  }

  function removePendingSyncTabId(tabId: number): Promise<boolean> {
    return enqueueSessionPending(async () => {
      const result = await storage.session.get(PENDING_SYNC_TABS_SESSION_KEY);
      const ids = normalizeTabIdArray(result[PENDING_SYNC_TABS_SESSION_KEY]);
      if (!ids.includes(tabId)) {
        return false;
      }
      await storage.session.set({
        [PENDING_SYNC_TABS_SESSION_KEY]: ids.filter((id) => id !== tabId),
      });
      return true;
    });
  }

  return {
    hasStoredState,
    loadState,
    saveState,
    initializeStateIfMissing,
    updateState,
    tryUpdateState,
    loadRssCache,
    saveRssCache,
    updateRssCache,
    loadLogStore,
    saveLogStore,
    clearLogStore,
    appendLogEntry: appendLogEntryDirect,
    getLogSnapshot,
    clearLogs,
    createLogger,
    addPendingSyncTabId,
    hasPendingSyncTabId,
    removePendingSyncTabId,
  };
}
