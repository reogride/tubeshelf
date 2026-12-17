import { matchesSearchQuery } from "./chosung";
import type { RssVideoEntry } from "./rss-parser";
import { isValidChannelId, type TubeShelfState } from "./storage-schema";

export const KST_TIME_ZONE = "Asia/Seoul";
export const RSS_CACHE_TTL_MS = 15 * 60 * 1000;
export const RSS_BATCH_CONCURRENCY = 5;

export interface RssChannelCacheEntry {
  channelId: string;
  fetchedAt: string;
  videos: RssVideoEntry[];
}

export interface RssTodayCache {
  entries: Record<string, RssChannelCacheEntry>;
}

export type KstTodayFilterScope =
  | { kind: "favorites" }
  | { kind: "tracked_categories" }
  | { kind: "category"; categoryId: string };

export interface KstTodayVideoItem extends RssVideoEntry {
  channelName: string;
  channelHandle: string;
  categoryIds: string[];
  favorite: boolean;
}

export interface KstTodaySummary {
  kstDate: string;
  fetchedAt: string | null;
  channelCounts: Record<string, number>;
  categoryCounts: Record<string, number>;
  trackedChannelIds: string[];
  videos: KstTodayVideoItem[];
  failedChannelCount: number;
}

const kstDateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: KST_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const kstTimeFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: KST_TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function toValidDate(input: Date | string | number): Date | null {
  if (input instanceof Date) {
    return Number.isNaN(input.getTime()) ? null : input;
  }
  if (typeof input === "string" && input.trim().length === 0) {
    return null;
  }
  const date = new Date(input);
  return Number.isNaN(date.getTime()) ? null : date;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Formats a date/timestamp as `YYYY-MM-DD` in `Asia/Seoul` (KST) regardless of host timezone.
 */
export function getKstDateKey(input: Date | string | number): string | null {
  const date = toValidDate(input);
  if (!date) {
    return null;
  }

  const parts = kstDateFormatter.formatToParts(date);
  let year = "";
  let month = "";
  let day = "";

  for (const part of parts) {
    switch (part.type) {
      case "year":
        year = part.value;
        break;
      case "month":
        month = part.value;
        break;
      case "day":
        day = part.value;
        break;
      default:
        break;
    }
  }

  if (!year || !month || !day) {
    return null;
  }
  return `${year}-${month}-${day}`;
}

/**
 * Formats a date/timestamp as `HH:mm KST` in `Asia/Seoul`.
 */
export function formatKstTime(input: Date | string | number): string {
  const date = toValidDate(input);
  if (!date) {
    return "";
  }

  const parts = kstTimeFormatter.formatToParts(date);
  let hour = "";
  let minute = "";

  for (const part of parts) {
    switch (part.type) {
      case "hour":
        hour = part.value;
        break;
      case "minute":
        minute = part.value;
        break;
      default:
        break;
    }
  }

  if (!hour || !minute) {
    return "";
  }
  return `${hour}:${minute} KST`;
}

/**
 * Checks whether an ISO timestamp falls on today's calendar date in `Asia/Seoul` (00:00~23:59 KST).
 */
export function isPublishedTodayKst(
  publishedAt: string,
  now: Date | string | number = new Date(),
): boolean {
  const publishedKey = getKstDateKey(publishedAt);
  const todayKey = getKstDateKey(now);
  if (!publishedKey || !todayKey) {
    return false;
  }
  return publishedKey === todayKey;
}

function comparePublishedDesc(a: RssVideoEntry, b: RssVideoEntry): number {
  const timeA = Date.parse(a.publishedAt);
  const timeB = Date.parse(b.publishedAt);
  return (
    (Number.isFinite(timeB) ? timeB : 0) - (Number.isFinite(timeA) ? timeA : 0)
  );
}

/**
 * Filters RSS entries strictly for today's KST date, deduplicates by videoId, and sorts newest-first.
 */
export function filterTodayKstRssEntries(
  entries: readonly RssVideoEntry[],
  options?: { now?: Date | string | number; excludeShorts?: boolean },
): RssVideoEntry[] {
  const now = options?.now ?? new Date();
  const excludeShorts = options?.excludeShorts ?? true;
  const seenIds = new Set<string>();
  const matched: RssVideoEntry[] = [];

  for (const entry of entries) {
    if (!entry.videoId || seenIds.has(entry.videoId)) {
      continue;
    }
    if (excludeShorts && entry.isShort) {
      continue;
    }
    if (!isPublishedTodayKst(entry.publishedAt, now)) {
      continue;
    }
    seenIds.add(entry.videoId);
    matched.push(entry);
  }

  matched.sort(comparePublishedDesc);

  return matched;
}

/**
 * Returns unique valid `UC...` channel IDs that belong to Favorites or any `trackRssToday` category.
 */
export function getTrackedRssChannelIds(state: TubeShelfState): string[] {
  const trackedCategoryIds = new Set<string>();
  for (const cat of state.categories) {
    if (cat.trackRssToday) {
      trackedCategoryIds.add(cat.id);
    }
  }

  const seen = new Set<string>();
  const favoriteIds: string[] = [];
  const categoryIds: string[] = [];

  for (const channel of state.channels) {
    if (!isValidChannelId(channel.id) || seen.has(channel.id)) {
      continue;
    }
    if (channel.favorite) {
      seen.add(channel.id);
      favoriteIds.push(channel.id);
      continue;
    }
    if (channel.categoryIds.some((id) => trackedCategoryIds.has(id))) {
      seen.add(channel.id);
      categoryIds.push(channel.id);
    }
  }

  return [...favoriteIds, ...categoryIds];
}

/**
 * Checks whether a cached channel RSS entry is still within the 15-minute TTL.
 */
export function isRssCacheEntryFresh(
  entry: RssChannelCacheEntry | undefined,
  nowMs: number,
  ttlMs: number = RSS_CACHE_TTL_MS,
): boolean {
  if (
    !entry ||
    !Number.isFinite(nowMs) ||
    !Number.isFinite(ttlMs) ||
    ttlMs <= 0
  ) {
    return false;
  }
  const fetchedAtMs = Date.parse(entry.fetchedAt);
  if (!Number.isFinite(fetchedAtMs)) {
    return false;
  }
  const ageMs = nowMs - fetchedAtMs;
  return ageMs >= 0 && ageMs < ttlMs;
}

function parseCachedRssVideoEntry(input: unknown): RssVideoEntry | null {
  if (!isRecord(input)) {
    return null;
  }
  if (
    typeof input.videoId !== "string" ||
    input.videoId.trim().length === 0 ||
    typeof input.channelId !== "string" ||
    typeof input.title !== "string" ||
    typeof input.url !== "string" ||
    input.url.trim().length === 0 ||
    typeof input.publishedAt !== "string" ||
    typeof input.isShort !== "boolean"
  ) {
    return null;
  }
  return {
    videoId: input.videoId,
    channelId: input.channelId,
    title: input.title,
    url: input.url,
    publishedAt: input.publishedAt,
    isShort: input.isShort,
  };
}

/**
 * Safely parses and normalizes a raw RSS cache payload from storage.
 */
export function parseRssTodayCache(input: unknown): RssTodayCache {
  if (!isRecord(input) || !isRecord(input.entries)) {
    return { entries: {} };
  }

  const entries: Record<string, RssChannelCacheEntry> = {};
  for (const [key, rawEntry] of Object.entries(input.entries)) {
    if (!isValidChannelId(key) || !isRecord(rawEntry)) {
      continue;
    }
    if (
      typeof rawEntry.channelId !== "string" ||
      rawEntry.channelId !== key ||
      typeof rawEntry.fetchedAt !== "string" ||
      !Number.isFinite(Date.parse(rawEntry.fetchedAt)) ||
      !Array.isArray(rawEntry.videos)
    ) {
      continue;
    }

    const videos: RssVideoEntry[] = [];
    for (const rawVideo of rawEntry.videos) {
      const parsed = parseCachedRssVideoEntry(rawVideo);
      if (parsed) {
        videos.push(parsed);
      }
    }

    entries[key] = {
      channelId: key,
      fetchedAt: rawEntry.fetchedAt,
      videos,
    };
  }

  return { entries };
}

/**
 * Drops stale cache entries for channels no longer present in `validChannelIds`.
 */
export function pruneRssTodayCache(
  cache: RssTodayCache,
  validChannelIds: ReadonlySet<string>,
): RssTodayCache {
  const entries: Record<string, RssChannelCacheEntry> = {};
  for (const [channelId, entry] of Object.entries(cache.entries)) {
    if (validChannelIds.has(channelId)) {
      entries[channelId] = entry;
    }
  }
  return { entries };
}

/**
 * Aggregates today's KST video counts and flat video list across tracked channels.
 */
export function buildKstTodaySummary(
  state: TubeShelfState,
  cache: RssTodayCache,
  options?: {
    now?: Date | string | number;
    excludeShorts?: boolean;
    failedChannelCount?: number;
  },
): KstTodaySummary {
  const now = options?.now ?? new Date();
  const kstDate = getKstDateKey(now) ?? "";
  const excludeShorts =
    options?.excludeShorts ?? state.preferences.excludeShortsByDefault;
  const failedChannelCount = Math.max(0, options?.failedChannelCount ?? 0);

  const trackedChannelIds = getTrackedRssChannelIds(state);
  const channelById = new Map(state.channels.map((ch) => [ch.id, ch]));

  const channelCounts: Record<string, number> = {};
  const todayVideosByChannel = new Map<string, RssVideoEntry[]>();
  const videoById = new Map<string, KstTodayVideoItem>();
  let latestFetchedAtMs = -1;
  let latestFetchedAt: string | null = null;

  for (const channelId of trackedChannelIds) {
    const channel = channelById.get(channelId);
    if (!channel) {
      continue;
    }
    const cacheEntry = cache.entries[channelId];
    if (!cacheEntry) {
      continue;
    }

    const fetchedAtMs = Date.parse(cacheEntry.fetchedAt);
    if (Number.isFinite(fetchedAtMs) && fetchedAtMs > latestFetchedAtMs) {
      latestFetchedAtMs = fetchedAtMs;
      latestFetchedAt = cacheEntry.fetchedAt;
    }

    const todayEntries = filterTodayKstRssEntries(cacheEntry.videos, {
      now,
      excludeShorts,
    });
    if (todayEntries.length === 0) {
      continue;
    }

    channelCounts[channelId] = todayEntries.length;
    todayVideosByChannel.set(channelId, todayEntries);

    for (const entry of todayEntries) {
      if (videoById.has(entry.videoId)) {
        continue;
      }
      videoById.set(entry.videoId, {
        ...entry,
        channelId: entry.channelId || channel.id,
        channelName: channel.name,
        channelHandle: channel.handle,
        categoryIds: [...channel.categoryIds],
        favorite: channel.favorite,
      });
    }
  }

  const trackedSet = new Set(trackedChannelIds);
  const categoryCounts: Record<string, number> = {};
  for (const category of state.categories) {
    const uniqueVideoIds = new Set<string>();
    for (const channel of state.channels) {
      if (!trackedSet.has(channel.id)) {
        continue;
      }
      if (!channel.categoryIds.includes(category.id)) {
        continue;
      }
      const chVideos = todayVideosByChannel.get(channel.id);
      if (!chVideos) {
        continue;
      }
      for (const video of chVideos) {
        uniqueVideoIds.add(video.videoId);
      }
    }
    if (uniqueVideoIds.size > 0) {
      categoryCounts[category.id] = uniqueVideoIds.size;
    }
  }

  const videos = Array.from(videoById.values()).sort(comparePublishedDesc);

  return {
    kstDate,
    fetchedAt: latestFetchedAt,
    channelCounts,
    categoryCounts,
    trackedChannelIds,
    videos,
    failedChannelCount,
  };
}

/**
 * Filters aggregated KST today videos by UI scope (`favorites`, `tracked_categories`, or `category`) and keyword/chosung.
 */
export function filterKstTodayVideos(
  videos: readonly KstTodayVideoItem[],
  state: TubeShelfState,
  scope: KstTodayFilterScope,
  options?: { keyword?: string },
): KstTodayVideoItem[] {
  const trackedCategoryIds = new Set<string>();
  for (const cat of state.categories) {
    if (cat.trackRssToday) {
      trackedCategoryIds.add(cat.id);
    }
  }

  const keyword = options?.keyword?.trim() ?? "";

  return videos.filter((video) => {
    switch (scope.kind) {
      case "favorites":
        if (!video.favorite) {
          return false;
        }
        break;
      case "tracked_categories":
        if (!video.categoryIds.some((id) => trackedCategoryIds.has(id))) {
          return false;
        }
        break;
      case "category":
        if (!video.categoryIds.includes(scope.categoryId)) {
          return false;
        }
        break;
    }

    if (keyword.length > 0) {
      return (
        matchesSearchQuery(video.title, keyword) ||
        matchesSearchQuery(video.channelName, keyword)
      );
    }

    return true;
  });
}
