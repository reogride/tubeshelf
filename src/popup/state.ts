import {
  CATEGORY_COLORS,
  type ChannelRecord,
  type CollectorPageSnapshot,
  formatKstTimestamp,
  getSortedCategories,
  type KstTodayFilterScope,
  type KstTodaySummary,
  pruneSelectionSet,
  type TubeShelfState,
  type VideoCopyFormat,
} from "../domain";
import {
  type BulkCategoryAssignMode,
  type CategoryReorderDirection,
  type Logger,
  type RuntimeTransport,
  t,
} from "../shared";
import type { SearchInputHandle, ToastController } from "../ui";

export const PAGE_SIZE = 60;

export type PopupTab = "fav" | "cat" | "link";
export type CategoryFilterMode = "all" | "uncat";
export type LinkSubView = "page" | "today";
export type TodayScopeKind = KstTodayFilterScope["kind"];

export interface PopupUiState {
  state: TubeShelfState | null;
  activeTab: PopupTab;
  query: string;
  settingsOpen: boolean;
  catFilterMode: CategoryFilterMode;
  newCategoryColor: string;
  expandedCategoryIds: Set<string>;
  editingCategoryId: string | null;
  confirmDeleteCategoryId: string | null;
  assigningChannelKey: string | null;
  bulkPickerCategoryId: string | null;
  bulkPickerQuery: string;
  bulkPickerSelectedIds: Set<string>;
  bulkPickerLimit: number;
  uncatBulkMode: boolean;
  uncatSelectedIds: Set<string>;
  uncatBulkTargetCategoryId: string;
  favLimit: number;
  searchAllLimit: number;
  uncatLimit: number;
  categoryLimits: Map<string, number>;
  collectorLoading: boolean;
  collectorError: string | null;
  collectorSnapshot: CollectorPageSnapshot | null;
  collectorKeyword: string;
  collectorShortsInitialized: boolean;
  collectorExcludeShorts: boolean;
  collectorExcludeAds: boolean;
  collectorExcludeLive: boolean;
  collectorFormat: VideoCopyFormat;
  collectorSelectedIds: Set<string>;
  collectorListLimit: number;
  linkSubView: LinkSubView;
  todayLoading: boolean;
  todayError: string | null;
  todaySummary: KstTodaySummary | null;
  todayScopeKind: TodayScopeKind;
  todaySelectedCategoryId: string;
  todayShortsInitialized: boolean;
  todayExcludeShorts: boolean;
  copyingRssChannelId: string | null;
}

export interface PopupElements {
  openManagerButton: HTMLButtonElement;
  headerSyncButton: HTMLButtonElement;
  settingsToggleButton: HTMLButtonElement;
  settingsCloseButton: HTMLButtonElement;
  statusBanner: HTMLDivElement;
  settingsDrawer: HTMLElement;
  lastSyncedText: HTMLParagraphElement;
  drawerSyncButton: HTMLButtonElement;
  exportButton: HTMLButtonElement;
  importModeSelect: HTMLSelectElement;
  importFileInput: HTMLInputElement;
  importTriggerButton: HTMLButtonElement;
  logLevelSelect: HTMLSelectElement;
  logUsageText: HTMLParagraphElement;
  downloadLogsButton: HTMLButtonElement;
  clearLogsButton: HTMLButtonElement;
  controls: HTMLDivElement;
  searchInput: SearchInputHandle;
  tabFavButton: HTMLButtonElement;
  tabCatButton: HTMLButtonElement;
  tabLinkButton: HTMLButtonElement;
  body: HTMLElement;
  footerStats: HTMLSpanElement;
  footerSyncButton: HTMLButtonElement;
}

export interface PopupActions {
  renderBody(): void;
  showStatus(message: string, tone?: "info" | "error"): void;
  openChannelTab(channel: ChannelRecord): Promise<void>;
  handleToggleFavorite(channel: ChannelRecord): Promise<void>;
  handleSetChannelCategories(
    channelId: string,
    categoryIds: string[],
  ): Promise<void>;
  handleCreateCategory(name: string, color: string): Promise<boolean>;
  handleUpdateCategory(payload: {
    categoryId: string;
    name?: string;
    color?: string;
    trackRssToday?: boolean;
  }): Promise<boolean>;
  handleReorderCategory(
    categoryId: string,
    direction: CategoryReorderDirection,
  ): Promise<void>;
  handleDeleteCategory(categoryId: string): Promise<void>;
  handleBulkAssignCategory(
    channelIds: string[],
    categoryId: string,
    mode: BulkCategoryAssignMode,
  ): Promise<number | null>;
  handleBulkSetFavorite(
    channelIds: string[],
    favorite: boolean,
  ): Promise<number | null>;
  refreshState(): Promise<void>;
  refreshLogUsage(): Promise<void>;
  refreshTodayRss(forceRefresh?: boolean): Promise<void>;
  refreshCollectorSnapshot(): Promise<void>;
  copySingleChannelRss(channel: ChannelRecord): Promise<void>;
  setStateDirect(nextState: TubeShelfState): void;
}

export interface PopupContext {
  doc: Document;
  uiState: PopupUiState;
  elements: PopupElements;
  toast: ToastController;
  transport: RuntimeTransport;
  logger: Logger;
  copyText: (text: string) => Promise<boolean>;
  openTab: (url: string) => Promise<void>;
  downloadFile: (content: string, mimeType: string, filename: string) => void;
  now: () => Date;
  actions: PopupActions;
}

export function createInitialPopupUiState(): PopupUiState {
  return {
    state: null,
    activeTab: "fav",
    query: "",
    settingsOpen: false,
    catFilterMode: "all",
    newCategoryColor: CATEGORY_COLORS[0],
    expandedCategoryIds: new Set(),
    editingCategoryId: null,
    confirmDeleteCategoryId: null,
    assigningChannelKey: null,
    bulkPickerCategoryId: null,
    bulkPickerQuery: "",
    bulkPickerSelectedIds: new Set(),
    bulkPickerLimit: PAGE_SIZE,
    uncatBulkMode: false,
    uncatSelectedIds: new Set(),
    uncatBulkTargetCategoryId: "",
    favLimit: PAGE_SIZE,
    searchAllLimit: PAGE_SIZE,
    uncatLimit: PAGE_SIZE,
    categoryLimits: new Map(),
    collectorLoading: false,
    collectorError: null,
    collectorSnapshot: null,
    collectorKeyword: "",
    collectorShortsInitialized: false,
    collectorExcludeShorts: true,
    collectorExcludeAds: true,
    collectorExcludeLive: true,
    collectorFormat: "url",
    collectorSelectedIds: new Set(),
    collectorListLimit: PAGE_SIZE,
    linkSubView: "page",
    todayLoading: false,
    todayError: null,
    todaySummary: null,
    todayScopeKind: "favorites",
    todaySelectedCategoryId: "",
    todayShortsInitialized: false,
    todayExcludeShorts: true,
    copyingRssChannelId: null,
  };
}

/**
 * Prunes stale category/channel IDs from popup UI state after a `TubeShelfState` update.
 */
export function reconcilePopupUiState(
  uiState: PopupUiState,
  nextState: TubeShelfState,
): void {
  const validCatIds = new Set(nextState.categories.map((cat) => cat.id));
  pruneSelectionSet(uiState.expandedCategoryIds, validCatIds);

  if (
    uiState.editingCategoryId &&
    !validCatIds.has(uiState.editingCategoryId)
  ) {
    uiState.editingCategoryId = null;
  }
  if (
    uiState.confirmDeleteCategoryId &&
    !validCatIds.has(uiState.confirmDeleteCategoryId)
  ) {
    uiState.confirmDeleteCategoryId = null;
  }
  if (
    uiState.bulkPickerCategoryId &&
    !validCatIds.has(uiState.bulkPickerCategoryId)
  ) {
    uiState.bulkPickerCategoryId = null;
    uiState.bulkPickerQuery = "";
    uiState.bulkPickerSelectedIds.clear();
  }

  const validChannelIds = new Set(nextState.channels.map((ch) => ch.id));
  pruneSelectionSet(uiState.bulkPickerSelectedIds, validChannelIds);
  pruneSelectionSet(uiState.uncatSelectedIds, validChannelIds);

  const sortedCats = getSortedCategories(nextState);
  if (!validCatIds.has(uiState.uncatBulkTargetCategoryId)) {
    uiState.uncatBulkTargetCategoryId = sortedCats[0]?.id ?? "";
  }
  if (!validCatIds.has(uiState.todaySelectedCategoryId)) {
    const trackedFirst = sortedCats.find((cat) => cat.trackRssToday);
    uiState.todaySelectedCategoryId =
      trackedFirst?.id ?? sortedCats[0]?.id ?? "";
  }

  if (!uiState.collectorShortsInitialized) {
    uiState.collectorShortsInitialized = true;
    uiState.collectorExcludeShorts =
      nextState.preferences.excludeShortsByDefault;
  }
  if (!uiState.todayShortsInitialized) {
    uiState.todayShortsInitialized = true;
    uiState.todayExcludeShorts = nextState.preferences.excludeShortsByDefault;
  }
}

export function formatLastSynced(iso: string | null): string {
  if (!iso) {
    return t("popupLastSyncedNone");
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return t("popupLastSyncedValue", iso);
  }
  return t("popupLastSyncedValue", formatKstTimestamp(date));
}

export function formatKb(bytes: number): string {
  return Math.round(bytes / 1024).toLocaleString("en-US");
}

export function formatLogFilename(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `tubeshelf-logs-${year}-${month}-${day}.log`;
}

export function triggerFileDownload(
  doc: Document,
  win: Window,
  content: string,
  mimeType: string,
  filename: string,
): void {
  const blob = new Blob([content], { type: mimeType });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = doc.createElement("a");
  anchor.href = objectUrl;
  anchor.download = filename;
  doc.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  win.setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 1000);
}

export function createSectionHeading(
  doc: Document,
  text: string,
): HTMLDivElement {
  const heading = doc.createElement("div");
  heading.className = "ts-section-heading";
  heading.textContent = text;
  return heading;
}

export function createEmptyState(
  doc: Document,
  message: string,
): HTMLDivElement {
  const empty = doc.createElement("div");
  empty.className = "ts-empty";
  empty.textContent = message;
  return empty;
}

export function createLoadMoreButton(
  doc: Document,
  remainingCount: number,
  onLoadMore: () => void,
): HTMLButtonElement {
  const btn = doc.createElement("button");
  btn.type = "button";
  btn.className = "ts-btn ts-btn-full";
  btn.textContent = t("commonLoadMoreRemaining", remainingCount);
  btn.addEventListener("click", onLoadMore);
  return btn;
}
