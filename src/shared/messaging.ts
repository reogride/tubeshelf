import {
  type ActiveLogLevel,
  type CollectedVideoItem,
  type CollectorPageKind,
  type CollectorPageSnapshot,
  isLogLevel,
  isValidChannelId,
  isValidYouTubeVideoId,
  type KstTodaySummary,
  type KstTodayVideoItem,
  type LogLevel,
  parseState,
  type RssVideoEntry,
  type ScannedChannel,
  type TubeShelfState,
} from "../domain";
import { type I18nKey, localizeError, t } from "./i18n";
import {
  registerExtensionMessageListener,
  sendExtensionMessage,
} from "./runtime/webext";

export type BackupImportMode = "merge" | "overwrite";
export type CategoryReorderDirection = "up" | "down";
export type BulkCategoryAssignMode = "add" | "remove";
export type ManagerInitialView = "all" | "uncat" | "fav" | "settings";

export type RuntimeMessage =
  | { type: "TUBESHELF_TRIGGER_SYNC" }
  | {
      type: "TUBESHELF_RECONCILE_SYNC";
      scanned: ScannedChannel[];
      nowIso: string;
    }
  | { type: "TUBESHELF_GET_STATE" }
  | { type: "TUBESHELF_EXPORT_BACKUP" }
  | {
      type: "TUBESHELF_IMPORT_BACKUP";
      rawJson: string;
      mode: BackupImportMode;
    }
  | { type: "TUBESHELF_SET_LOG_LEVEL"; logLevel: LogLevel }
  | {
      type: "TUBESHELF_APPEND_LOG";
      level: ActiveLogLevel;
      module: string;
      message: string;
      context?: Record<string, unknown>;
      timestampIso: string;
    }
  | { type: "TUBESHELF_GET_LOGS" }
  | { type: "TUBESHELF_CLEAR_LOGS" }
  | { type: "TUBESHELF_TOGGLE_LAUNCHER" }
  | { type: "TUBESHELF_TOGGLE_FAVORITE"; channelId: string }
  | {
      type: "TUBESHELF_SET_CHANNEL_CATEGORIES";
      channelId: string;
      categoryIds: string[];
    }
  | { type: "TUBESHELF_CREATE_CATEGORY"; name: string; color?: string }
  | {
      type: "TUBESHELF_UPDATE_CATEGORY";
      categoryId: string;
      name?: string;
      color?: string;
      trackRssToday?: boolean;
    }
  | {
      type: "TUBESHELF_REORDER_CATEGORY";
      categoryId: string;
      direction: CategoryReorderDirection;
    }
  | { type: "TUBESHELF_DELETE_CATEGORY"; categoryId: string }
  | {
      type: "TUBESHELF_BULK_ASSIGN_CATEGORY";
      channelIds: string[];
      categoryId: string;
      mode: BulkCategoryAssignMode;
    }
  | {
      type: "TUBESHELF_BULK_SET_FAVORITE";
      channelIds: string[];
      favorite: boolean;
    }
  | {
      type: "TUBESHELF_UPSERT_CHANNEL";
      channel: ScannedChannel;
      nowIso: string;
    }
  | {
      type: "TUBESHELF_OPEN_MANAGER";
      view?: ManagerInitialView;
    }
  | {
      type: "TUBESHELF_FETCH_CHANNEL_RSS";
      channelId: string;
      excludeShorts?: boolean;
      forceRefresh?: boolean;
    }
  | {
      type: "TUBESHELF_GET_TODAY_RSS";
      forceRefresh?: boolean;
      excludeShorts?: boolean;
    }
  | { type: "TUBESHELF_COLLECT_PAGE_VIDEOS" };

export type SyncSkipReason =
  | "empty_scan"
  | "aborted"
  | "already_running"
  | "not_channels_page";

export type SyncTriggerResult =
  | { status: "opened_channels_page"; tabId: number }
  | {
      status: "completed";
      added: number;
      removed: number;
      updated: number;
      total: number;
    }
  | { status: "skipped"; reason: SyncSkipReason };

export type RuntimeResponse =
  | { ok: true; type: "TUBESHELF_TRIGGER_SYNC"; result: SyncTriggerResult }
  | {
      ok: true;
      type: "TUBESHELF_RECONCILE_SYNC";
      added: number;
      removed: number;
      updated: number;
      total: number;
      skippedReason?: "empty_scan";
    }
  | { ok: true; type: "TUBESHELF_GET_STATE"; state: TubeShelfState }
  | {
      ok: true;
      type: "TUBESHELF_EXPORT_BACKUP";
      json: string;
      filename: string;
    }
  | { ok: true; type: "TUBESHELF_IMPORT_BACKUP"; state: TubeShelfState }
  | { ok: true; type: "TUBESHELF_SET_LOG_LEVEL"; logLevel: LogLevel }
  | { ok: true; type: "TUBESHELF_APPEND_LOG" }
  | {
      ok: true;
      type: "TUBESHELF_GET_LOGS";
      text: string;
      activeBytes: number;
      archiveBytes: number;
      maxBytesPerSlot: number;
    }
  | { ok: true; type: "TUBESHELF_CLEAR_LOGS" }
  | { ok: true; type: "TUBESHELF_TOGGLE_LAUNCHER" }
  | { ok: true; type: "TUBESHELF_TOGGLE_FAVORITE"; state: TubeShelfState }
  | {
      ok: true;
      type: "TUBESHELF_SET_CHANNEL_CATEGORIES";
      state: TubeShelfState;
    }
  | { ok: true; type: "TUBESHELF_CREATE_CATEGORY"; state: TubeShelfState }
  | { ok: true; type: "TUBESHELF_UPDATE_CATEGORY"; state: TubeShelfState }
  | { ok: true; type: "TUBESHELF_REORDER_CATEGORY"; state: TubeShelfState }
  | { ok: true; type: "TUBESHELF_DELETE_CATEGORY"; state: TubeShelfState }
  | {
      ok: true;
      type: "TUBESHELF_BULK_ASSIGN_CATEGORY";
      state: TubeShelfState;
      affectedCount: number;
    }
  | {
      ok: true;
      type: "TUBESHELF_BULK_SET_FAVORITE";
      state: TubeShelfState;
      affectedCount: number;
    }
  | {
      ok: true;
      type: "TUBESHELF_UPSERT_CHANNEL";
      state: TubeShelfState;
    }
  | {
      ok: true;
      type: "TUBESHELF_OPEN_MANAGER";
    }
  | {
      ok: true;
      type: "TUBESHELF_FETCH_CHANNEL_RSS";
      channelId: string;
      videos: RssVideoEntry[];
    }
  | {
      ok: true;
      type: "TUBESHELF_GET_TODAY_RSS";
      summary: KstTodaySummary;
    }
  | {
      ok: true;
      type: "TUBESHELF_COLLECT_PAGE_VIDEOS";
      snapshot: CollectorPageSnapshot;
    }
  | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function parseNonEmptyStringArray(input: unknown): string[] | null {
  if (!Array.isArray(input)) {
    return null;
  }
  const items: string[] = [];
  for (const entry of input) {
    if (!isNonEmptyString(entry)) {
      return null;
    }
    items.push(entry);
  }
  return items;
}

function parseChannelIdArray(input: unknown): string[] | null {
  if (!Array.isArray(input) || input.length === 0) {
    return null;
  }
  const ids: string[] = [];
  for (const entry of input) {
    if (typeof entry !== "string" || !isValidChannelId(entry)) {
      return null;
    }
    ids.push(entry);
  }
  return ids;
}

function parseScannedChannel(item: unknown): ScannedChannel | null {
  if (!isRecord(item)) {
    return null;
  }
  if (
    typeof item.id !== "string" ||
    !isValidChannelId(item.id) ||
    typeof item.name !== "string" ||
    typeof item.handle !== "string" ||
    typeof item.url !== "string" ||
    typeof item.avatarUrl !== "string"
  ) {
    return null;
  }
  return {
    id: item.id,
    name: item.name,
    handle: item.handle,
    url: item.url,
    avatarUrl: item.avatarUrl,
  };
}

function parseScannedChannelArray(input: unknown): ScannedChannel[] | null {
  if (!Array.isArray(input)) {
    return null;
  }
  const channels: ScannedChannel[] = [];
  for (const item of input) {
    const parsed = parseScannedChannel(item);
    if (!parsed) {
      return null;
    }
    channels.push(parsed);
  }
  return channels;
}

function isManagerInitialView(value: unknown): value is ManagerInitialView {
  return (
    value === "all" ||
    value === "uncat" ||
    value === "fav" ||
    value === "settings"
  );
}

function parseRssVideoEntry(item: unknown): RssVideoEntry | null {
  if (!isRecord(item)) {
    return null;
  }
  if (
    !isNonEmptyString(item.videoId) ||
    typeof item.channelId !== "string" ||
    typeof item.title !== "string" ||
    !isNonEmptyString(item.url) ||
    typeof item.publishedAt !== "string" ||
    typeof item.isShort !== "boolean"
  ) {
    return null;
  }
  return {
    videoId: item.videoId,
    channelId: item.channelId,
    title: item.title,
    url: item.url,
    publishedAt: item.publishedAt,
    isShort: item.isShort,
  };
}

function parseRssVideoEntryArray(input: unknown): RssVideoEntry[] | null {
  if (!Array.isArray(input)) {
    return null;
  }
  const entries: RssVideoEntry[] = [];
  for (const item of input) {
    const parsed = parseRssVideoEntry(item);
    if (!parsed) {
      return null;
    }
    entries.push(parsed);
  }
  return entries;
}

function isCollectorPageKind(value: unknown): value is CollectorPageKind {
  return (
    value === "results" ||
    value === "channel_videos" ||
    value === "playlist" ||
    value === "unsupported"
  );
}

function parseCollectedVideoItem(item: unknown): CollectedVideoItem | null {
  if (!isRecord(item)) {
    return null;
  }
  if (
    typeof item.videoId !== "string" ||
    !isValidYouTubeVideoId(item.videoId) ||
    typeof item.title !== "string" ||
    !isNonEmptyString(item.url) ||
    typeof item.channelName !== "string" ||
    typeof item.isShort !== "boolean" ||
    typeof item.isAd !== "boolean" ||
    typeof item.isLive !== "boolean"
  ) {
    return null;
  }
  return {
    videoId: item.videoId,
    title: item.title,
    url: item.url,
    channelName: item.channelName,
    isShort: item.isShort,
    isAd: item.isAd,
    isLive: item.isLive,
  };
}

function parseCollectorPageSnapshot(
  input: unknown,
): CollectorPageSnapshot | null {
  if (!isRecord(input) || !isCollectorPageKind(input.pageKind)) {
    return null;
  }
  if (
    typeof input.pageUrl !== "string" ||
    typeof input.pageTitle !== "string" ||
    !Array.isArray(input.videos) ||
    typeof input.isAutoLoading !== "boolean"
  ) {
    return null;
  }
  if (
    input.autoLoadTarget !== null &&
    (typeof input.autoLoadTarget !== "number" ||
      !Number.isFinite(input.autoLoadTarget))
  ) {
    return null;
  }

  const videos: CollectedVideoItem[] = [];
  for (const rawItem of input.videos) {
    const parsed = parseCollectedVideoItem(rawItem);
    if (!parsed) {
      return null;
    }
    videos.push(parsed);
  }

  return {
    pageKind: input.pageKind,
    pageUrl: input.pageUrl,
    pageTitle: input.pageTitle,
    videos,
    isAutoLoading: input.isAutoLoading,
    autoLoadTarget: input.autoLoadTarget,
  };
}

function parseCountRecord(input: unknown): Record<string, number> | null {
  if (!isRecord(input)) {
    return null;
  }
  const counts: Record<string, number> = {};
  for (const [key, value] of Object.entries(input)) {
    if (
      !isNonEmptyString(key) ||
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      value < 0
    ) {
      return null;
    }
    counts[key] = value;
  }
  return counts;
}

function parseKstTodayVideoItem(item: unknown): KstTodayVideoItem | null {
  const base = parseRssVideoEntry(item);
  if (!base || !isRecord(item)) {
    return null;
  }
  if (
    typeof item.channelName !== "string" ||
    typeof item.channelHandle !== "string" ||
    typeof item.favorite !== "boolean" ||
    !Array.isArray(item.categoryIds)
  ) {
    return null;
  }
  const categoryIds: string[] = [];
  for (const catId of item.categoryIds) {
    if (!isNonEmptyString(catId)) {
      return null;
    }
    categoryIds.push(catId);
  }
  return {
    ...base,
    channelName: item.channelName,
    channelHandle: item.channelHandle,
    categoryIds,
    favorite: item.favorite,
  };
}

function parseKstTodaySummary(input: unknown): KstTodaySummary | null {
  if (!isRecord(input)) {
    return null;
  }
  if (
    typeof input.kstDate !== "string" ||
    (input.fetchedAt !== null && typeof input.fetchedAt !== "string") ||
    typeof input.failedChannelCount !== "number" ||
    !Number.isFinite(input.failedChannelCount) ||
    input.failedChannelCount < 0 ||
    !Array.isArray(input.trackedChannelIds) ||
    !Array.isArray(input.videos)
  ) {
    return null;
  }

  const channelCounts = parseCountRecord(input.channelCounts);
  const categoryCounts = parseCountRecord(input.categoryCounts);
  if (!channelCounts || !categoryCounts) {
    return null;
  }

  const trackedChannelIds: string[] = [];
  for (const chId of input.trackedChannelIds) {
    if (typeof chId !== "string" || !isValidChannelId(chId)) {
      return null;
    }
    trackedChannelIds.push(chId);
  }

  const videos: KstTodayVideoItem[] = [];
  for (const rawVideo of input.videos) {
    const parsed = parseKstTodayVideoItem(rawVideo);
    if (!parsed) {
      return null;
    }
    videos.push(parsed);
  }

  return {
    kstDate: input.kstDate,
    fetchedAt: input.fetchedAt,
    channelCounts,
    categoryCounts,
    trackedChannelIds,
    videos,
    failedChannelCount: input.failedChannelCount,
  };
}

export function parseRuntimeMessage(input: unknown): RuntimeMessage | null {
  if (!isRecord(input) || typeof input.type !== "string") {
    return null;
  }

  switch (input.type) {
    case "TUBESHELF_TRIGGER_SYNC":
      return { type: "TUBESHELF_TRIGGER_SYNC" };
    case "TUBESHELF_RECONCILE_SYNC": {
      const scanned = parseScannedChannelArray(input.scanned);
      if (!scanned || typeof input.nowIso !== "string") {
        return null;
      }
      return {
        type: "TUBESHELF_RECONCILE_SYNC",
        scanned,
        nowIso: input.nowIso,
      };
    }
    case "TUBESHELF_GET_STATE":
      return { type: "TUBESHELF_GET_STATE" };
    case "TUBESHELF_EXPORT_BACKUP":
      return { type: "TUBESHELF_EXPORT_BACKUP" };
    case "TUBESHELF_IMPORT_BACKUP": {
      if (
        typeof input.rawJson === "string" &&
        (input.mode === "merge" || input.mode === "overwrite")
      ) {
        return {
          type: "TUBESHELF_IMPORT_BACKUP",
          rawJson: input.rawJson,
          mode: input.mode,
        };
      }
      return null;
    }
    case "TUBESHELF_SET_LOG_LEVEL": {
      if (isLogLevel(input.logLevel)) {
        return {
          type: "TUBESHELF_SET_LOG_LEVEL",
          logLevel: input.logLevel,
        };
      }
      return null;
    }
    case "TUBESHELF_APPEND_LOG": {
      if (
        !isLogLevel(input.level) ||
        input.level === "OFF" ||
        typeof input.module !== "string" ||
        typeof input.message !== "string" ||
        typeof input.timestampIso !== "string"
      ) {
        return null;
      }
      if (input.context !== undefined && !isRecord(input.context)) {
        return null;
      }
      return {
        type: "TUBESHELF_APPEND_LOG",
        level: input.level,
        module: input.module,
        message: input.message,
        context: input.context,
        timestampIso: input.timestampIso,
      };
    }
    case "TUBESHELF_GET_LOGS":
      return { type: "TUBESHELF_GET_LOGS" };
    case "TUBESHELF_CLEAR_LOGS":
      return { type: "TUBESHELF_CLEAR_LOGS" };
    case "TUBESHELF_TOGGLE_LAUNCHER":
      return { type: "TUBESHELF_TOGGLE_LAUNCHER" };
    case "TUBESHELF_TOGGLE_FAVORITE": {
      if (
        typeof input.channelId === "string" &&
        isValidChannelId(input.channelId)
      ) {
        return {
          type: "TUBESHELF_TOGGLE_FAVORITE",
          channelId: input.channelId,
        };
      }
      return null;
    }
    case "TUBESHELF_SET_CHANNEL_CATEGORIES": {
      const categoryIds = parseNonEmptyStringArray(input.categoryIds);
      if (
        typeof input.channelId === "string" &&
        isValidChannelId(input.channelId) &&
        categoryIds !== null
      ) {
        return {
          type: "TUBESHELF_SET_CHANNEL_CATEGORIES",
          channelId: input.channelId,
          categoryIds,
        };
      }
      return null;
    }
    case "TUBESHELF_CREATE_CATEGORY": {
      if (!isNonEmptyString(input.name)) {
        return null;
      }
      if (input.color !== undefined && !isNonEmptyString(input.color)) {
        return null;
      }
      return {
        type: "TUBESHELF_CREATE_CATEGORY",
        name: input.name,
        ...(input.color !== undefined ? { color: input.color } : {}),
      };
    }
    case "TUBESHELF_UPDATE_CATEGORY": {
      if (!isNonEmptyString(input.categoryId)) {
        return null;
      }
      if (input.name !== undefined && !isNonEmptyString(input.name)) {
        return null;
      }
      if (input.color !== undefined && !isNonEmptyString(input.color)) {
        return null;
      }
      if (
        input.trackRssToday !== undefined &&
        typeof input.trackRssToday !== "boolean"
      ) {
        return null;
      }
      if (
        input.name === undefined &&
        input.color === undefined &&
        input.trackRssToday === undefined
      ) {
        return null;
      }
      return {
        type: "TUBESHELF_UPDATE_CATEGORY",
        categoryId: input.categoryId,
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.color !== undefined ? { color: input.color } : {}),
        ...(input.trackRssToday !== undefined
          ? { trackRssToday: input.trackRssToday }
          : {}),
      };
    }
    case "TUBESHELF_REORDER_CATEGORY": {
      if (
        isNonEmptyString(input.categoryId) &&
        (input.direction === "up" || input.direction === "down")
      ) {
        return {
          type: "TUBESHELF_REORDER_CATEGORY",
          categoryId: input.categoryId,
          direction: input.direction,
        };
      }
      return null;
    }
    case "TUBESHELF_DELETE_CATEGORY": {
      if (isNonEmptyString(input.categoryId)) {
        return {
          type: "TUBESHELF_DELETE_CATEGORY",
          categoryId: input.categoryId,
        };
      }
      return null;
    }
    case "TUBESHELF_BULK_ASSIGN_CATEGORY": {
      const channelIds = parseChannelIdArray(input.channelIds);
      if (
        channelIds === null ||
        !isNonEmptyString(input.categoryId) ||
        (input.mode !== "add" && input.mode !== "remove")
      ) {
        return null;
      }
      return {
        type: "TUBESHELF_BULK_ASSIGN_CATEGORY",
        channelIds,
        categoryId: input.categoryId,
        mode: input.mode,
      };
    }
    case "TUBESHELF_BULK_SET_FAVORITE": {
      const channelIds = parseChannelIdArray(input.channelIds);
      if (channelIds === null || typeof input.favorite !== "boolean") {
        return null;
      }
      return {
        type: "TUBESHELF_BULK_SET_FAVORITE",
        channelIds,
        favorite: input.favorite,
      };
    }
    case "TUBESHELF_UPSERT_CHANNEL": {
      const channel = parseScannedChannel(input.channel);
      if (!channel || typeof input.nowIso !== "string") {
        return null;
      }
      return {
        type: "TUBESHELF_UPSERT_CHANNEL",
        channel,
        nowIso: input.nowIso,
      };
    }
    case "TUBESHELF_OPEN_MANAGER": {
      if (input.view !== undefined && !isManagerInitialView(input.view)) {
        return null;
      }
      return {
        type: "TUBESHELF_OPEN_MANAGER",
        ...(input.view !== undefined ? { view: input.view } : {}),
      };
    }
    case "TUBESHELF_FETCH_CHANNEL_RSS": {
      if (
        typeof input.channelId !== "string" ||
        !isValidChannelId(input.channelId)
      ) {
        return null;
      }
      if (
        input.excludeShorts !== undefined &&
        typeof input.excludeShorts !== "boolean"
      ) {
        return null;
      }
      if (
        input.forceRefresh !== undefined &&
        typeof input.forceRefresh !== "boolean"
      ) {
        return null;
      }
      return {
        type: "TUBESHELF_FETCH_CHANNEL_RSS",
        channelId: input.channelId,
        ...(input.excludeShorts !== undefined
          ? { excludeShorts: input.excludeShorts }
          : {}),
        ...(input.forceRefresh !== undefined
          ? { forceRefresh: input.forceRefresh }
          : {}),
      };
    }
    case "TUBESHELF_GET_TODAY_RSS": {
      if (
        input.forceRefresh !== undefined &&
        typeof input.forceRefresh !== "boolean"
      ) {
        return null;
      }
      if (
        input.excludeShorts !== undefined &&
        typeof input.excludeShorts !== "boolean"
      ) {
        return null;
      }
      return {
        type: "TUBESHELF_GET_TODAY_RSS",
        ...(input.forceRefresh !== undefined
          ? { forceRefresh: input.forceRefresh }
          : {}),
        ...(input.excludeShorts !== undefined
          ? { excludeShorts: input.excludeShorts }
          : {}),
      };
    }
    case "TUBESHELF_COLLECT_PAGE_VIDEOS":
      return { type: "TUBESHELF_COLLECT_PAGE_VIDEOS" };
    default:
      return null;
  }
}

function parseSyncTriggerResult(input: unknown): SyncTriggerResult | null {
  if (!isRecord(input) || typeof input.status !== "string") {
    return null;
  }
  switch (input.status) {
    case "opened_channels_page":
      if (typeof input.tabId === "number") {
        return { status: "opened_channels_page", tabId: input.tabId };
      }
      return null;
    case "completed":
      if (
        typeof input.added === "number" &&
        typeof input.removed === "number" &&
        typeof input.updated === "number" &&
        typeof input.total === "number"
      ) {
        return {
          status: "completed",
          added: input.added,
          removed: input.removed,
          updated: input.updated,
          total: input.total,
        };
      }
      return null;
    case "skipped":
      if (
        input.reason === "empty_scan" ||
        input.reason === "aborted" ||
        input.reason === "already_running" ||
        input.reason === "not_channels_page"
      ) {
        return { status: "skipped", reason: input.reason };
      }
      return null;
    default:
      return null;
  }
}

export function parseRuntimeResponse(input: unknown): RuntimeResponse | null {
  if (!isRecord(input) || typeof input.ok !== "boolean") {
    return null;
  }
  if (!input.ok) {
    return typeof input.error === "string"
      ? { ok: false, error: input.error }
      : null;
  }
  if (typeof input.type !== "string") {
    return null;
  }

  switch (input.type) {
    case "TUBESHELF_TRIGGER_SYNC": {
      const result = parseSyncTriggerResult(input.result);
      return result
        ? { ok: true, type: "TUBESHELF_TRIGGER_SYNC", result }
        : null;
    }
    case "TUBESHELF_RECONCILE_SYNC": {
      if (
        typeof input.added === "number" &&
        typeof input.removed === "number" &&
        typeof input.updated === "number" &&
        typeof input.total === "number" &&
        (input.skippedReason === undefined ||
          input.skippedReason === "empty_scan")
      ) {
        return {
          ok: true,
          type: "TUBESHELF_RECONCILE_SYNC",
          added: input.added,
          removed: input.removed,
          updated: input.updated,
          total: input.total,
          ...(input.skippedReason === "empty_scan"
            ? { skippedReason: "empty_scan" }
            : {}),
        };
      }
      return null;
    }
    case "TUBESHELF_GET_STATE": {
      const parsed = parseState(input.state);
      return parsed.ok
        ? { ok: true, type: "TUBESHELF_GET_STATE", state: parsed.value }
        : null;
    }
    case "TUBESHELF_EXPORT_BACKUP":
      if (
        typeof input.json === "string" &&
        typeof input.filename === "string"
      ) {
        return {
          ok: true,
          type: "TUBESHELF_EXPORT_BACKUP",
          json: input.json,
          filename: input.filename,
        };
      }
      return null;
    case "TUBESHELF_IMPORT_BACKUP": {
      const parsed = parseState(input.state);
      return parsed.ok
        ? { ok: true, type: "TUBESHELF_IMPORT_BACKUP", state: parsed.value }
        : null;
    }
    case "TUBESHELF_SET_LOG_LEVEL":
      return isLogLevel(input.logLevel)
        ? {
            ok: true,
            type: "TUBESHELF_SET_LOG_LEVEL",
            logLevel: input.logLevel,
          }
        : null;
    case "TUBESHELF_APPEND_LOG":
      return { ok: true, type: "TUBESHELF_APPEND_LOG" };
    case "TUBESHELF_GET_LOGS":
      if (
        typeof input.text === "string" &&
        typeof input.activeBytes === "number" &&
        typeof input.archiveBytes === "number" &&
        typeof input.maxBytesPerSlot === "number"
      ) {
        return {
          ok: true,
          type: "TUBESHELF_GET_LOGS",
          text: input.text,
          activeBytes: input.activeBytes,
          archiveBytes: input.archiveBytes,
          maxBytesPerSlot: input.maxBytesPerSlot,
        };
      }
      return null;
    case "TUBESHELF_CLEAR_LOGS":
      return { ok: true, type: "TUBESHELF_CLEAR_LOGS" };
    case "TUBESHELF_TOGGLE_LAUNCHER":
      return { ok: true, type: "TUBESHELF_TOGGLE_LAUNCHER" };
    case "TUBESHELF_OPEN_MANAGER":
      return { ok: true, type: "TUBESHELF_OPEN_MANAGER" };
    case "TUBESHELF_FETCH_CHANNEL_RSS": {
      const videos = parseRssVideoEntryArray(input.videos);
      if (
        typeof input.channelId !== "string" ||
        !isValidChannelId(input.channelId) ||
        !videos
      ) {
        return null;
      }
      return {
        ok: true,
        type: "TUBESHELF_FETCH_CHANNEL_RSS",
        channelId: input.channelId,
        videos,
      };
    }
    case "TUBESHELF_GET_TODAY_RSS": {
      const summary = parseKstTodaySummary(input.summary);
      return summary
        ? {
            ok: true,
            type: "TUBESHELF_GET_TODAY_RSS",
            summary,
          }
        : null;
    }
    case "TUBESHELF_COLLECT_PAGE_VIDEOS": {
      const snapshot = parseCollectorPageSnapshot(input.snapshot);
      return snapshot
        ? {
            ok: true,
            type: "TUBESHELF_COLLECT_PAGE_VIDEOS",
            snapshot,
          }
        : null;
    }
    case "TUBESHELF_TOGGLE_FAVORITE":
    case "TUBESHELF_SET_CHANNEL_CATEGORIES":
    case "TUBESHELF_CREATE_CATEGORY":
    case "TUBESHELF_UPDATE_CATEGORY":
    case "TUBESHELF_REORDER_CATEGORY":
    case "TUBESHELF_DELETE_CATEGORY":
    case "TUBESHELF_UPSERT_CHANNEL": {
      const parsed = parseState(input.state);
      return parsed.ok
        ? { ok: true, type: input.type, state: parsed.value }
        : null;
    }
    case "TUBESHELF_BULK_ASSIGN_CATEGORY":
    case "TUBESHELF_BULK_SET_FAVORITE": {
      const parsed = parseState(input.state);
      if (
        !parsed.ok ||
        typeof input.affectedCount !== "number" ||
        !Number.isFinite(input.affectedCount)
      ) {
        return null;
      }
      return {
        ok: true,
        type: input.type,
        state: parsed.value,
        affectedCount: input.affectedCount,
      };
    }
    default:
      return null;
  }
}

export type RuntimeMessageOf<T extends RuntimeMessage["type"]> = Extract<
  RuntimeMessage,
  { type: T }
>;

export type RuntimeSuccessResponse<T extends RuntimeMessage["type"]> = Extract<
  RuntimeResponse,
  { ok: true; type: T }
>;

export type RuntimeRequestResult<T extends RuntimeMessage["type"]> =
  | { ok: true; data: RuntimeSuccessResponse<T> }
  | { ok: false; error: string };

export type RuntimeTransport = (
  message: RuntimeMessage,
) => Promise<RuntimeResponse>;

function isMatchingSuccessResponse<T extends RuntimeMessage["type"]>(
  response: RuntimeResponse,
  expectedType: T,
): response is RuntimeSuccessResponse<T> {
  return response.ok && response.type === expectedType;
}

export async function sendRuntimeMessage(
  message: RuntimeMessage,
): Promise<RuntimeResponse> {
  const raw: unknown = await sendExtensionMessage(message);
  return (
    parseRuntimeResponse(raw) ?? {
      ok: false,
      error: t("errInvalidRuntimeResponse"),
    }
  );
}

/**
 * Sends a typed runtime request, correlates the matching success payload, and localizes errors.
 */
export async function requestRuntime<T extends RuntimeMessage["type"]>(
  message: RuntimeMessageOf<T>,
  fallbackErrorKey: I18nKey,
  transport: RuntimeTransport = sendRuntimeMessage,
): Promise<RuntimeRequestResult<T>> {
  try {
    const response = await transport(message);
    const expectedType: T = message.type;
    if (isMatchingSuccessResponse<T>(response, expectedType)) {
      return { ok: true, data: response };
    }
    if (!response.ok) {
      return {
        ok: false,
        error: localizeError(response.error, fallbackErrorKey),
      };
    }
    return {
      ok: false,
      error: t(fallbackErrorKey),
    };
  } catch {
    return {
      ok: false,
      error: t(fallbackErrorKey),
    };
  }
}

export function registerRuntimeMessageHandler(
  handler: (
    message: RuntimeMessage,
  ) => Promise<RuntimeResponse | undefined> | RuntimeResponse | undefined,
): () => void {
  return registerExtensionMessageListener((rawMessage) => {
    const parsed = parseRuntimeMessage(rawMessage);
    if (!parsed) {
      return undefined;
    }
    return handler(parsed);
  });
}
