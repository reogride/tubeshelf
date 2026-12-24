import {
  buildChannelVideosUrl,
  type ChannelRecord,
  getSortedCategories,
  getUncategorizedChannels,
  pruneSelectionSet,
  type TubeShelfState,
} from "../domain";
import {
  type BulkCategoryAssignMode,
  type CategoryReorderDirection,
  copyChannelLatestRssLinks,
  copyTextToClipboard,
  createLogger,
  createTubeShelfStateStore,
  formatSyncTriggerNotice,
  getUiLanguage,
  type Logger,
  openExtensionTab,
  openManagerDashboard,
  type RuntimeTransport,
  requestRuntime,
  sendRuntimeMessage,
  type TubeShelfStateStore,
  t,
} from "../shared";
import {
  createToastController,
  type ToastController,
  type TubeShelfTheme,
} from "../ui";
import { renderCategoriesTab } from "./categories-tab";
import { renderFavoritesTab } from "./favorites-tab";
import { renderLinkCollectorTab } from "./link-tab";
import { buildPopupShell } from "./shell";
import {
  createEmptyState,
  createInitialPopupUiState,
  PAGE_SIZE,
  type PopupActions,
  type PopupContext,
  type PopupElements,
  type PopupUiState,
  reconcilePopupUiState,
} from "./state";

const defaultLogger = createLogger("popup");

export interface PopupControllerOptions {
  root?: HTMLElement;
  doc?: Document;
  win?: Window;
  transport?: RuntimeTransport;
  stateStore?: TubeShelfStateStore;
  copyText?: (text: string) => Promise<boolean>;
  openTab?: (url: string) => Promise<void>;
  toast?: ToastController;
  logger?: Logger;
  now?: () => Date;
}

export interface PopupController {
  start(): Promise<void>;
  dispose(): void;
  getUiState(): PopupUiState;
}

function detectPopupTheme(win: Window): TubeShelfTheme {
  if (
    typeof win.matchMedia === "function" &&
    win.matchMedia("(prefers-color-scheme: light)").matches
  ) {
    return "light";
  }
  return "dark";
}

/**
 * Creates the 380px toolbar popup controller with injectable runtime, DOM, and clipboard adapters.
 */
export function createPopupController(
  options?: PopupControllerOptions,
): PopupController {
  const doc = options?.doc ?? document;
  const win = options?.win ?? window;
  const transport = options?.transport ?? sendRuntimeMessage;
  const logger = options?.logger ?? defaultLogger;
  const copyText =
    options?.copyText ?? ((text: string) => copyTextToClipboard(text, doc));
  const openTab = options?.openTab ?? openExtensionTab;
  const getNow = options?.now ?? (() => new Date());

  const uiState = createInitialPopupUiState();
  const ownsStateStore = !options?.stateStore;
  const stateStore =
    options?.stateStore ?? createTubeShelfStateStore({ transport });

  let elements: PopupElements | null = null;
  let unsubscribeState: (() => void) | null = null;
  let todayRequestSeq = 0;

  function showStatus(message: string, tone: "info" | "error" = "info"): void {
    if (!elements) return;
    elements.statusBanner.textContent = message;
    elements.statusBanner.dataset.tone = tone;
    elements.statusBanner.hidden = false;
  }

  function applyState(nextState: TubeShelfState, deferRender = false): void {
    uiState.state = nextState;
    if (!elements) return;

    const uncatCount = getUncategorizedChannels(nextState).length;
    elements.footerStats.textContent = t("popupFooterStats", [
      nextState.channels.length,
      uncatCount,
    ]);

    reconcilePopupUiState(uiState, nextState);

    if (!deferRender) {
      renderBody();
    }
  }

  function renderBody(): void {
    if (!elements || !ctx) return;
    const body = elements.body;
    body.replaceChildren();

    elements.tabFavButton.setAttribute(
      "aria-selected",
      uiState.activeTab === "fav" ? "true" : "false",
    );
    elements.tabCatButton.setAttribute(
      "aria-selected",
      uiState.activeTab === "cat" ? "true" : "false",
    );
    elements.tabLinkButton.setAttribute(
      "aria-selected",
      uiState.activeTab === "link" ? "true" : "false",
    );

    if (uiState.activeTab === "link") {
      renderLinkCollectorTab(ctx, body);
      return;
    }

    if (!uiState.state) {
      body.appendChild(createEmptyState(doc, t("commonLoadingData")));
      return;
    }

    const sortedCategories = getSortedCategories(uiState.state);
    if (uiState.activeTab === "fav") {
      renderFavoritesTab(ctx, body, uiState.state, sortedCategories);
    } else {
      renderCategoriesTab(ctx, body, uiState.state, sortedCategories);
    }
  }

  let ctx: PopupContext | null = null;

  async function refreshState(): Promise<void> {
    const result = await requestRuntime(
      { type: "TUBESHELF_GET_STATE" },
      "errLoadState",
      transport,
    );
    if (!result.ok) {
      showStatus(result.error, "error");
      return;
    }
    stateStore.setState(result.data.state);
  }

  async function handleSyncClick(): Promise<void> {
    if (!elements) return;
    elements.headerSyncButton.disabled = true;
    elements.footerSyncButton.disabled = true;
    try {
      const result = await requestRuntime(
        { type: "TUBESHELF_TRIGGER_SYNC" },
        "errSyncRequestFailed",
        transport,
      );
      if (!result.ok) {
        showStatus(result.error, "error");
        return;
      }

      const notice = formatSyncTriggerNotice(result.data.result);
      if (notice.completed) {
        await refreshState();
        void refreshTodayRss(false);
      }
      showStatus(notice.message, notice.tone === "error" ? "error" : "info");
    } finally {
      if (elements) {
        elements.headerSyncButton.disabled = false;
        elements.footerSyncButton.disabled = false;
      }
    }
  }

  async function refreshTodayRss(forceRefresh = false): Promise<void> {
    const seq = ++todayRequestSeq;
    uiState.todayLoading = true;
    uiState.todayError = null;
    if (uiState.activeTab === "link" && uiState.linkSubView === "today") {
      renderBody();
    }

    try {
      const result = await requestRuntime(
        {
          type: "TUBESHELF_GET_TODAY_RSS",
          forceRefresh,
          excludeShorts: uiState.todayExcludeShorts,
        },
        "errFetchTodayRss",
        transport,
      );
      if (seq !== todayRequestSeq) {
        return;
      }
      if (!result.ok) {
        uiState.todayError = result.error;
        return;
      }
      uiState.todaySummary = result.data.summary;
    } finally {
      if (seq === todayRequestSeq) {
        uiState.todayLoading = false;
        renderBody();
      }
    }
  }

  async function refreshCollectorSnapshot(): Promise<void> {
    uiState.collectorLoading = true;
    uiState.collectorError = null;
    if (uiState.activeTab === "link") {
      renderBody();
    }

    try {
      const result = await requestRuntime(
        { type: "TUBESHELF_COLLECT_PAGE_VIDEOS" },
        "errCollectPageVideos",
        transport,
      );
      if (!result.ok) {
        uiState.collectorError = result.error;
        return;
      }

      uiState.collectorSnapshot = result.data.snapshot;
      const validIds = new Set(
        result.data.snapshot.videos.map((v) => v.videoId),
      );
      pruneSelectionSet(uiState.collectorSelectedIds, validIds);
      uiState.collectorListLimit = PAGE_SIZE;
    } finally {
      uiState.collectorLoading = false;
      if (uiState.activeTab === "link") {
        renderBody();
      }
    }
  }

  async function copySingleChannelRss(channel: ChannelRecord): Promise<void> {
    if (!ctx || uiState.copyingRssChannelId === channel.id) {
      return;
    }
    uiState.copyingRssChannelId = channel.id;
    try {
      const res = await copyChannelLatestRssLinks({
        channelId: channel.id,
        excludeShorts: uiState.todayExcludeShorts,
        transport,
        copyText,
      });
      if (!res.ok) {
        switch (res.reason) {
          case "fetch_failed":
            ctx.toast.show(res.error, 3000);
            return;
          case "empty":
            ctx.toast.show(t("popupRssEmptyToast", channel.name), 3000);
            return;
          case "clipboard_failed":
            showStatus(t("commonClipboardCopyFailed"), "error");
            return;
        }
      }
      ctx.toast.show(t("popupRssCopiedToast", [channel.name, res.count]), 3000);
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      await logger.warn("Failed to copy single channel RSS in popup", {
        channelId: channel.id,
        error: errMsg,
      });
      ctx.toast.show(t("errCopyRss"), 3000);
    } finally {
      uiState.copyingRssChannelId = null;
    }
  }

  const actions: PopupActions = {
    renderBody,
    showStatus,
    async openChannelTab(channel: ChannelRecord): Promise<void> {
      await openTab(buildChannelVideosUrl(channel));
    },
    async handleToggleFavorite(channel: ChannelRecord): Promise<void> {
      const result = await stateStore.commitStateMessage(
        {
          type: "TUBESHELF_TOGGLE_FAVORITE",
          channelId: channel.id,
        },
        "errToggleFavorite",
      );
      if (!result.ok) {
        showStatus(result.error, "error");
        return;
      }
      void refreshTodayRss(false);
    },
    async handleSetChannelCategories(
      channelId: string,
      categoryIds: string[],
    ): Promise<void> {
      const result = await stateStore.commitStateMessage(
        {
          type: "TUBESHELF_SET_CHANNEL_CATEGORIES",
          channelId,
          categoryIds,
        },
        "errSetCategories",
      );
      if (!result.ok) {
        showStatus(result.error, "error");
      }
    },
    async handleCreateCategory(name: string, color: string): Promise<boolean> {
      const trimmed = name.trim();
      if (trimmed.length === 0) {
        showStatus(t("errCategoryNameEmpty"), "error");
        return false;
      }
      const previousIds = new Set(
        uiState.state?.categories.map((cat) => cat.id) ?? [],
      );
      const result = await requestRuntime(
        {
          type: "TUBESHELF_CREATE_CATEGORY",
          name: trimmed,
          color,
        },
        "errCreateCategory",
        transport,
      );
      if (!result.ok) {
        showStatus(result.error, "error");
        return false;
      }
      for (const cat of result.data.state.categories) {
        if (!previousIds.has(cat.id)) {
          uiState.expandedCategoryIds.add(cat.id);
        }
      }
      stateStore.setState(result.data.state);
      showStatus(t("popupCategoryCreated", trimmed));
      return true;
    },
    async handleUpdateCategory(payload: {
      categoryId: string;
      name?: string;
      color?: string;
      trackRssToday?: boolean;
    }): Promise<boolean> {
      const result = await stateStore.commitStateMessage(
        {
          type: "TUBESHELF_UPDATE_CATEGORY",
          ...payload,
        },
        "errUpdateCategory",
      );
      if (!result.ok) {
        showStatus(result.error, "error");
        return false;
      }
      return true;
    },
    async handleReorderCategory(
      categoryId: string,
      direction: CategoryReorderDirection,
    ): Promise<void> {
      const result = await stateStore.commitStateMessage(
        {
          type: "TUBESHELF_REORDER_CATEGORY",
          categoryId,
          direction,
        },
        "errReorderCategory",
      );
      if (!result.ok) {
        showStatus(result.error, "error");
      }
    },
    async handleDeleteCategory(categoryId: string): Promise<void> {
      const result = await requestRuntime(
        {
          type: "TUBESHELF_DELETE_CATEGORY",
          categoryId,
        },
        "errDeleteCategory",
        transport,
      );
      if (!result.ok) {
        showStatus(result.error, "error");
        return;
      }
      uiState.confirmDeleteCategoryId = null;
      stateStore.setState(result.data.state);
      void refreshTodayRss(false);
      showStatus(t("popupCategoryDeleted"));
    },
    async handleBulkAssignCategory(
      channelIds: string[],
      categoryId: string,
      mode: BulkCategoryAssignMode,
    ): Promise<number | null> {
      if (channelIds.length === 0) {
        return null;
      }
      const result = await stateStore.commitStateMessage(
        {
          type: "TUBESHELF_BULK_ASSIGN_CATEGORY",
          channelIds,
          categoryId,
          mode,
        },
        "errBulkAssignCategory",
      );
      if (!result.ok) {
        showStatus(result.error, "error");
        return null;
      }
      void refreshTodayRss(false);
      return result.data.affectedCount;
    },
    async handleBulkSetFavorite(
      channelIds: string[],
      favorite: boolean,
    ): Promise<number | null> {
      if (channelIds.length === 0) {
        return null;
      }
      const result = await stateStore.commitStateMessage(
        {
          type: "TUBESHELF_BULK_SET_FAVORITE",
          channelIds,
          favorite,
        },
        "errBulkSetFavorite",
      );
      if (!result.ok) {
        showStatus(result.error, "error");
        return null;
      }
      void refreshTodayRss(false);
      return result.data.affectedCount;
    },
    refreshState,
    refreshTodayRss,
    refreshCollectorSnapshot,
    copySingleChannelRss,
    setStateDirect: (nextState) => {
      stateStore.setState(nextState);
    },
  };

  async function start(): Promise<void> {
    if (doc.documentElement) {
      doc.documentElement.lang = getUiLanguage();
    }
    if ("title" in doc) {
      doc.title = t("popupDocumentTitle");
    }

    const root = options?.root ?? doc.getElementById("app");
    if (!root) {
      return;
    }

    const popupToast =
      options?.toast ??
      createToastController({
        root,
        detectTheme: () => detectPopupTheme(win),
      });

    elements = buildPopupShell(
      doc,
      root,
      (value) => {
        if (uiState.activeTab === "link") {
          uiState.collectorKeyword = value;
          uiState.collectorListLimit = PAGE_SIZE;
          renderBody();
          return;
        }
        uiState.query = value;
        uiState.favLimit = PAGE_SIZE;
        uiState.searchAllLimit = PAGE_SIZE;
        uiState.uncatLimit = PAGE_SIZE;
        uiState.categoryLimits.clear();
        uiState.assigningChannelKey = null;
        renderBody();
      },
      (tab) => {
        uiState.activeTab = tab;
        uiState.assigningChannelKey = null;
        if (elements) {
          if (tab === "link") {
            elements.searchInput.input.placeholder = t(
              "popupSearchVideosPlaceholder",
            );
            elements.searchInput.setValue(uiState.collectorKeyword);
            if (uiState.linkSubView === "page") {
              void refreshCollectorSnapshot();
            } else if (!uiState.todaySummary && !uiState.todayLoading) {
              void refreshTodayRss(false);
            }
          } else {
            elements.searchInput.input.placeholder = t(
              "commonChannelSearchPlaceholder",
            );
            elements.searchInput.setValue(uiState.query);
          }
        }
        renderBody();
      },
    );

    ctx = {
      doc,
      uiState,
      elements,
      toast: popupToast,
      transport,
      logger,
      copyText,
      openTab,
      now: getNow,
      actions,
    };

    elements.openManagerButton.addEventListener("click", () => {
      void openManagerDashboard(undefined, transport);
    });
    elements.settingsToggleButton.addEventListener("click", () => {
      void openManagerDashboard("settings", transport);
    });
    elements.headerSyncButton.addEventListener("click", () => {
      void handleSyncClick();
    });
    elements.footerSyncButton.addEventListener("click", () => {
      void handleSyncClick();
    });

    unsubscribeState = stateStore.subscribe((nextState, meta) => {
      const isExternalEdit =
        meta?.source === "storage" && uiState.editingCategoryId !== null;
      applyState(nextState, isExternalEdit);
    });

    await stateStore.start();
    if (!stateStore.getState()) {
      showStatus(t("errLoadState"), "error");
    }
    void refreshTodayRss(false);
  }

  function dispose(): void {
    todayRequestSeq += 1;
    unsubscribeState?.();
    unsubscribeState = null;
    if (ownsStateStore) {
      stateStore.dispose();
    }
    elements = null;
    ctx = null;
  }

  return {
    start,
    dispose,
    getUiState: () => uiState,
  };
}

if (
  typeof document !== "undefined" &&
  document.getElementById("app") !== null
) {
  void createPopupController().start();
}
