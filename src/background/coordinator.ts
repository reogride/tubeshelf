import {
  type BulkMutationResult,
  bulkAssignCategory,
  bulkSetFavorite,
  classifyCollectorPage,
  createCategory,
  deleteCategory,
  exportBackupJson,
  importBackupJson,
  isChannelsFeedPathname,
  type ParseResult,
  type ReconcileResult,
  reconcileSubscriptions,
  reorderCategory,
  setChannelCategories,
  type TubeShelfState,
  toggleChannelFavorite,
  updateCategory,
  upsertChannel,
} from "../domain";
import {
  type BackgroundRuntimePort,
  type ExtensionTabInfo,
  localizeDomainError,
  type ManagerInitialView,
  parseRuntimeMessage,
  parseRuntimeResponse,
  type RuntimeResponse,
  t,
} from "../shared";
import { createRssService, type RssService } from "./rss-service";
import { type BackgroundStore, createBackgroundStore } from "./storage-store";

const CHANNELS_FEED_URL = "https://www.youtube.com/feed/channels";

export interface BackgroundCoordinatorDeps {
  runtime: BackgroundRuntimePort;
  store?: BackgroundStore;
  rssService?: RssService;
  now?: () => Date;
}

export interface BackgroundCoordinator {
  handleMessage(rawMessage: unknown): Promise<RuntimeResponse>;
  handleInstalled(): Promise<void>;
  handleTabUpdated(
    tabId: number,
    changeInfo: { status?: string },
    tab: ExtensionTabInfo,
  ): Promise<void>;
  handleTabRemoved(tabId: number): Promise<void>;
  handleCommand(command: string): Promise<void>;
}

function isYouTubeUrl(url: string): boolean {
  try {
    return new URL(url).origin === "https://www.youtube.com";
  } catch {
    return false;
  }
}

function isChannelsFeedUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.origin === "https://www.youtube.com" &&
      isChannelsFeedPathname(parsed.pathname)
    );
  } catch {
    return false;
  }
}

function formatBackupFilename(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `tubeshelf-backup-${year}-${month}-${day}.json`;
}

/**
 * Creates the background orchestration module owning state/cache/log queues, sync tab tracking, and message dispatch.
 */
export function createBackgroundCoordinator(
  deps: BackgroundCoordinatorDeps,
): BackgroundCoordinator {
  const getNow = deps.now ?? (() => new Date());
  const store = deps.store ?? createBackgroundStore(deps.runtime.storage);
  const logger = store.createLogger("background", getNow);
  const rssService =
    deps.rssService ??
    createRssService({
      loadState: store.loadState,
      loadCache: store.loadRssCache,
      updateCache: store.updateRssCache,
      logger,
      now: getNow,
    });

  async function commitStateMutation(params: {
    mutate: (current: TubeShelfState) => ParseResult<TubeShelfState>;
    failLogMessage: string;
    failLogContext?: Record<string, unknown>;
    buildSuccess: (
      state: TubeShelfState,
    ) => Promise<RuntimeResponse> | RuntimeResponse;
  }): Promise<RuntimeResponse> {
    const result = await store.tryUpdateState<ParseResult<TubeShelfState>>(
      (current) => {
        const mutated = params.mutate(current);
        if (!mutated.ok) {
          return { commit: false, result: mutated };
        }
        return { commit: true, nextState: mutated.value, result: mutated };
      },
    );

    if (!result.ok) {
      await logger.warn(params.failLogMessage, {
        ...params.failLogContext,
        code: result.error.code,
        error: result.error.message,
      });
      return {
        ok: false,
        error: localizeDomainError(result.error),
      };
    }

    return params.buildSuccess(result.value);
  }

  async function commitBulkMutation(params: {
    mutate: (current: TubeShelfState) => BulkMutationResult;
    failLogMessage: string;
    failLogContext?: Record<string, unknown>;
    buildSuccess: (
      state: TubeShelfState,
      affectedCount: number,
    ) => Promise<RuntimeResponse> | RuntimeResponse;
  }): Promise<RuntimeResponse> {
    const result = await store.tryUpdateState<BulkMutationResult>((current) => {
      const mutated = params.mutate(current);
      if (!mutated.ok) {
        return { commit: false, result: mutated };
      }
      return { commit: true, nextState: mutated.state, result: mutated };
    });

    if (!result.ok) {
      await logger.warn(params.failLogMessage, {
        ...params.failLogContext,
        code: result.error.code,
        error: result.error.message,
      });
      return {
        ok: false,
        error: localizeDomainError(result.error),
      };
    }

    return params.buildSuccess(result.state, result.affectedCount);
  }

  async function triggerSyncInTab(): Promise<RuntimeResponse> {
    const activeTabs = await deps.runtime.tabs.query({
      active: true,
      currentWindow: true,
    });
    const activeTab = activeTabs[0];

    if (
      activeTab?.id !== undefined &&
      typeof activeTab.url === "string" &&
      isChannelsFeedUrl(activeTab.url)
    ) {
      const rawResponse: unknown = await deps.runtime.tabs.sendMessage(
        activeTab.id,
        { type: "TUBESHELF_TRIGGER_SYNC" },
      );
      return (
        parseRuntimeResponse(rawResponse) ?? {
          ok: false,
          error: t("errUnexpectedChannelsResponse"),
        }
      );
    }

    if (
      activeTab?.id !== undefined &&
      typeof activeTab.url === "string" &&
      isYouTubeUrl(activeTab.url)
    ) {
      await store.addPendingSyncTabId(activeTab.id);
      await deps.runtime.tabs.update(activeTab.id, { url: CHANNELS_FEED_URL });
      await logger.info(
        "Navigated active YouTube tab to /feed/channels for sync",
        {
          tabId: activeTab.id,
        },
      );
      return {
        ok: true,
        type: "TUBESHELF_TRIGGER_SYNC",
        result: { status: "opened_channels_page", tabId: activeTab.id },
      };
    }

    const createdTab = await deps.runtime.tabs.create({
      url: CHANNELS_FEED_URL,
      active: true,
    });
    if (createdTab.id !== undefined) {
      await store.addPendingSyncTabId(createdTab.id);
      await logger.info("Opened new /feed/channels tab for sync", {
        tabId: createdTab.id,
      });
      return {
        ok: true,
        type: "TUBESHELF_TRIGGER_SYNC",
        result: { status: "opened_channels_page", tabId: createdTab.id },
      };
    }

    return {
      ok: false,
      error: t("errOpenChannelsPageFailed"),
    };
  }

  async function openManagerTab(view?: ManagerInitialView): Promise<void> {
    const baseUrl = deps.runtime.runtime.getURL("manager/index.html");
    const targetUrl = view ? `${baseUrl}?view=${view}` : baseUrl;
    const existingTabs = await deps.runtime.tabs.query({ url: `${baseUrl}*` });
    const existing = existingTabs[0];

    if (existing?.id !== undefined) {
      await deps.runtime.tabs.update(existing.id, {
        url: targetUrl,
        active: true,
      });
      if (existing.windowId !== undefined) {
        await deps.runtime.windows.update(existing.windowId, { focused: true });
      }
      return;
    }

    await deps.runtime.tabs.create({ url: targetUrl, active: true });
  }

  async function collectPageVideosFromActiveTab(): Promise<RuntimeResponse> {
    const tabs = await deps.runtime.tabs.query({
      active: true,
      currentWindow: true,
    });
    const activeTab = tabs[0];
    const tabUrl = typeof activeTab?.url === "string" ? activeTab.url : "";
    const tabTitle =
      typeof activeTab?.title === "string" ? activeTab.title : "";

    if (activeTab?.id === undefined || !isYouTubeUrl(tabUrl)) {
      return {
        ok: true,
        type: "TUBESHELF_COLLECT_PAGE_VIDEOS",
        snapshot: {
          pageKind: "unsupported",
          pageUrl: tabUrl,
          pageTitle: tabTitle,
          videos: [],
          isAutoLoading: false,
          autoLoadTarget: null,
        },
      };
    }

    const pageKind = classifyCollectorPage(new URL(tabUrl).pathname);
    if (pageKind === "unsupported") {
      return {
        ok: true,
        type: "TUBESHELF_COLLECT_PAGE_VIDEOS",
        snapshot: {
          pageKind: "unsupported",
          pageUrl: tabUrl,
          pageTitle: tabTitle,
          videos: [],
          isAutoLoading: false,
          autoLoadTarget: null,
        },
      };
    }

    try {
      const rawResponse: unknown = await deps.runtime.tabs.sendMessage(
        activeTab.id,
        { type: "TUBESHELF_COLLECT_PAGE_VIDEOS" },
      );
      const parsed = parseRuntimeResponse(rawResponse);
      if (parsed?.ok && parsed.type === "TUBESHELF_COLLECT_PAGE_VIDEOS") {
        return parsed;
      }
      if (parsed && !parsed.ok) {
        return parsed;
      }
      return {
        ok: false,
        error: t("errReloadYouTubeTab"),
      };
    } catch (error) {
      await logger.warn("Failed to collect page videos from active tab", {
        tabId: activeTab.id,
        error: error instanceof Error ? error.message : String(error),
      });
      return {
        ok: false,
        error: t("errReloadYouTubeTab"),
      };
    }
  }

  async function handleMessage(rawMessage: unknown): Promise<RuntimeResponse> {
    const message = parseRuntimeMessage(rawMessage);
    if (!message) {
      return { ok: false, error: t("errInvalidRuntimeMessage") };
    }

    try {
      switch (message.type) {
        case "TUBESHELF_GET_STATE": {
          const state = await store.loadState();
          return { ok: true, type: "TUBESHELF_GET_STATE", state };
        }
        case "TUBESHELF_RECONCILE_SYNC": {
          const reconciled = await store.tryUpdateState<ReconcileResult>(
            (current) => {
              const result = reconcileSubscriptions(
                current,
                message.scanned,
                message.nowIso,
              );
              if (result.skippedReason === "empty_scan") {
                return { commit: false, result };
              }
              return { commit: true, nextState: result.nextState, result };
            },
          );

          return {
            ok: true,
            type: "TUBESHELF_RECONCILE_SYNC",
            added: reconciled.added,
            removed: reconciled.removed,
            updated: reconciled.updated,
            total: reconciled.total,
            ...(reconciled.skippedReason === "empty_scan"
              ? { skippedReason: "empty_scan" }
              : {}),
          };
        }
        case "TUBESHELF_EXPORT_BACKUP": {
          const state = await store.loadState();
          const json = exportBackupJson(state);
          const filename = formatBackupFilename(getNow());
          await logger.info("Exported JSON backup", {
            channels: state.channels.length,
            categories: state.categories.length,
          });
          return {
            ok: true,
            type: "TUBESHELF_EXPORT_BACKUP",
            json,
            filename,
          };
        }
        case "TUBESHELF_IMPORT_BACKUP":
          return commitStateMutation({
            mutate: (current) =>
              importBackupJson(current, message.rawJson, message.mode),
            failLogMessage: "Backup import rejected",
            failLogContext: { mode: message.mode },
            buildSuccess: async (state) => {
              await logger.info("Imported JSON backup", {
                mode: message.mode,
                channels: state.channels.length,
                categories: state.categories.length,
              });
              return {
                ok: true,
                type: "TUBESHELF_IMPORT_BACKUP",
                state,
              };
            },
          });
        case "TUBESHELF_SET_LOG_LEVEL": {
          await store.updateState((current) => ({
            ...current,
            preferences: {
              ...current.preferences,
              logLevel: message.logLevel,
            },
          }));
          await logger.info("Updated log level", {
            logLevel: message.logLevel,
          });
          return {
            ok: true,
            type: "TUBESHELF_SET_LOG_LEVEL",
            logLevel: message.logLevel,
          };
        }
        case "TUBESHELF_APPEND_LOG": {
          await store.appendLogEntry({
            level: message.level,
            module: message.module,
            message: message.message,
            context: message.context,
            timestampIso: message.timestampIso,
          });
          return { ok: true, type: "TUBESHELF_APPEND_LOG" };
        }
        case "TUBESHELF_GET_LOGS": {
          const snapshot = await store.getLogSnapshot();
          return {
            ok: true,
            type: "TUBESHELF_GET_LOGS",
            text: snapshot.text,
            activeBytes: snapshot.activeBytes,
            archiveBytes: snapshot.archiveBytes,
            maxBytesPerSlot: snapshot.maxBytesPerSlot,
          };
        }
        case "TUBESHELF_CLEAR_LOGS": {
          await store.clearLogs();
          return { ok: true, type: "TUBESHELF_CLEAR_LOGS" };
        }
        case "TUBESHELF_TRIGGER_SYNC":
          return triggerSyncInTab();
        case "TUBESHELF_TOGGLE_LAUNCHER":
          return { ok: true, type: "TUBESHELF_TOGGLE_LAUNCHER" };
        case "TUBESHELF_TOGGLE_FAVORITE":
          return commitStateMutation({
            mutate: (current) =>
              toggleChannelFavorite(current, message.channelId),
            failLogMessage: "Failed to toggle favorite",
            failLogContext: { channelId: message.channelId },
            buildSuccess: async (state) => {
              await logger.info("Toggled channel favorite", {
                channelId: message.channelId,
              });
              return {
                ok: true,
                type: "TUBESHELF_TOGGLE_FAVORITE",
                state,
              };
            },
          });
        case "TUBESHELF_SET_CHANNEL_CATEGORIES":
          return commitStateMutation({
            mutate: (current) =>
              setChannelCategories(
                current,
                message.channelId,
                message.categoryIds,
              ),
            failLogMessage: "Failed to set channel categories",
            failLogContext: { channelId: message.channelId },
            buildSuccess: async (state) => {
              await logger.info("Updated channel categories", {
                channelId: message.channelId,
                categoryCount: message.categoryIds.length,
              });
              return {
                ok: true,
                type: "TUBESHELF_SET_CHANNEL_CATEGORIES",
                state,
              };
            },
          });
        case "TUBESHELF_CREATE_CATEGORY":
          return commitStateMutation({
            mutate: (current) =>
              createCategory(current, {
                name: message.name,
                color: message.color,
              }),
            failLogMessage: "Failed to create category",
            failLogContext: { name: message.name },
            buildSuccess: async (state) => {
              await logger.info("Created category", {
                name: message.name.trim(),
                totalCategories: state.categories.length,
              });
              return {
                ok: true,
                type: "TUBESHELF_CREATE_CATEGORY",
                state,
              };
            },
          });
        case "TUBESHELF_UPDATE_CATEGORY":
          return commitStateMutation({
            mutate: (current) =>
              updateCategory(current, {
                categoryId: message.categoryId,
                name: message.name,
                color: message.color,
                trackRssToday: message.trackRssToday,
              }),
            failLogMessage: "Failed to update category",
            failLogContext: { categoryId: message.categoryId },
            buildSuccess: async (state) => {
              await logger.info("Updated category", {
                categoryId: message.categoryId,
                nameUpdated: message.name !== undefined,
                colorUpdated: message.color !== undefined,
                trackRssToday: message.trackRssToday,
              });
              return {
                ok: true,
                type: "TUBESHELF_UPDATE_CATEGORY",
                state,
              };
            },
          });
        case "TUBESHELF_REORDER_CATEGORY":
          return commitStateMutation({
            mutate: (current) =>
              reorderCategory(current, message.categoryId, message.direction),
            failLogMessage: "Failed to reorder category",
            failLogContext: {
              categoryId: message.categoryId,
              direction: message.direction,
            },
            buildSuccess: async (state) => {
              await logger.info("Reordered category", {
                categoryId: message.categoryId,
                direction: message.direction,
              });
              return {
                ok: true,
                type: "TUBESHELF_REORDER_CATEGORY",
                state,
              };
            },
          });
        case "TUBESHELF_DELETE_CATEGORY":
          return commitStateMutation({
            mutate: (current) => deleteCategory(current, message.categoryId),
            failLogMessage: "Failed to delete category",
            failLogContext: { categoryId: message.categoryId },
            buildSuccess: async (state) => {
              await logger.info("Deleted category", {
                categoryId: message.categoryId,
                remainingCategories: state.categories.length,
              });
              return {
                ok: true,
                type: "TUBESHELF_DELETE_CATEGORY",
                state,
              };
            },
          });
        case "TUBESHELF_BULK_ASSIGN_CATEGORY":
          return commitBulkMutation({
            mutate: (current) =>
              bulkAssignCategory(current, {
                channelIds: message.channelIds,
                categoryId: message.categoryId,
                mode: message.mode,
              }),
            failLogMessage: "Failed to bulk assign category",
            failLogContext: {
              categoryId: message.categoryId,
              mode: message.mode,
              channelCount: message.channelIds.length,
            },
            buildSuccess: async (state, affectedCount) => {
              await logger.info("Bulk assigned category", {
                categoryId: message.categoryId,
                mode: message.mode,
                requestedCount: message.channelIds.length,
                affectedCount,
              });
              return {
                ok: true,
                type: "TUBESHELF_BULK_ASSIGN_CATEGORY",
                state,
                affectedCount,
              };
            },
          });
        case "TUBESHELF_BULK_SET_FAVORITE":
          return commitBulkMutation({
            mutate: (current) =>
              bulkSetFavorite(current, {
                channelIds: message.channelIds,
                favorite: message.favorite,
              }),
            failLogMessage: "Failed to bulk set favorites",
            failLogContext: {
              favorite: message.favorite,
              channelCount: message.channelIds.length,
            },
            buildSuccess: async (state, affectedCount) => {
              await logger.info("Bulk updated favorites", {
                favorite: message.favorite,
                requestedCount: message.channelIds.length,
                affectedCount,
              });
              return {
                ok: true,
                type: "TUBESHELF_BULK_SET_FAVORITE",
                state,
                affectedCount,
              };
            },
          });
        case "TUBESHELF_UPSERT_CHANNEL":
          return commitStateMutation({
            mutate: (current) =>
              upsertChannel(current, message.channel, message.nowIso),
            failLogMessage: "Failed to upsert channel",
            failLogContext: { channelId: message.channel.id },
            buildSuccess: async (state) => {
              await logger.info("Upserted channel from inline control", {
                channelId: message.channel.id,
                name: message.channel.name,
              });
              return {
                ok: true,
                type: "TUBESHELF_UPSERT_CHANNEL",
                state,
              };
            },
          });
        case "TUBESHELF_OPEN_MANAGER": {
          await openManagerTab(message.view);
          await logger.info("Opened manager dashboard tab", {
            view: message.view ?? "all",
          });
          return { ok: true, type: "TUBESHELF_OPEN_MANAGER" };
        }
        case "TUBESHELF_FETCH_CHANNEL_RSS": {
          const result = await rssService.fetchSingleChannelRss(
            message.channelId,
            {
              excludeShorts: message.excludeShorts,
              forceRefresh: message.forceRefresh,
            },
          );
          if (!result.ok) {
            return { ok: false, error: result.error };
          }
          return {
            ok: true,
            type: "TUBESHELF_FETCH_CHANNEL_RSS",
            channelId: message.channelId,
            videos: result.videos,
          };
        }
        case "TUBESHELF_GET_TODAY_RSS": {
          const summary = await rssService.getTodayRssSummary({
            forceRefresh: message.forceRefresh,
            excludeShorts: message.excludeShorts,
          });
          return {
            ok: true,
            type: "TUBESHELF_GET_TODAY_RSS",
            summary,
          };
        }
        case "TUBESHELF_COLLECT_PAGE_VIDEOS":
          return collectPageVideosFromActiveTab();
      }
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      await logger.error("Background message handler failed", {
        type: message.type,
        error: errMsg,
      });
      return {
        ok: false,
        error: t("errBackgroundGeneric"),
      };
    }
  }

  async function handleInstalled(): Promise<void> {
    const initialized = await store.initializeStateIfMissing();
    await logger.info("TubeShelf background initialized", {
      initializedDefaultState: initialized,
    });
  }

  async function handleTabUpdated(
    tabId: number,
    changeInfo: { status?: string },
    tab: ExtensionTabInfo,
  ): Promise<void> {
    if (
      changeInfo.status !== "complete" ||
      typeof tab.url !== "string" ||
      !isChannelsFeedUrl(tab.url)
    ) {
      return;
    }
    const wasPending = await store.removePendingSyncTabId(tabId);
    if (!wasPending) {
      return;
    }

    try {
      await deps.runtime.tabs.sendMessage(tabId, {
        type: "TUBESHELF_TRIGGER_SYNC",
      });
    } catch (error) {
      await logger.error("Failed to start sync after tab navigation", {
        tabId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  async function handleTabRemoved(tabId: number): Promise<void> {
    await store.removePendingSyncTabId(tabId);
  }

  async function handleCommand(command: string): Promise<void> {
    if (command !== "open-quick-launcher") {
      return;
    }
    const tabs = await deps.runtime.tabs.query({
      active: true,
      currentWindow: true,
    });
    const activeTab = tabs[0];
    if (
      activeTab?.id !== undefined &&
      typeof activeTab.url === "string" &&
      isYouTubeUrl(activeTab.url)
    ) {
      try {
        await deps.runtime.tabs.sendMessage(activeTab.id, {
          type: "TUBESHELF_TOGGLE_LAUNCHER",
        });
      } catch (error) {
        await logger.warn("Failed to toggle launcher on active tab", {
          tabId: activeTab.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  return {
    handleMessage,
    handleInstalled,
    handleTabUpdated,
    handleTabRemoved,
    handleCommand,
  };
}
