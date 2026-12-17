import {
  buildChannelRssFeedUrl,
  buildKstTodaySummary,
  filterRssEntries,
  getTrackedRssChannelIds,
  isRssCacheEntryFresh,
  isValidChannelId,
  type KstTodaySummary,
  parseYouTubeRssXml,
  pruneRssTodayCache,
  RSS_BATCH_CONCURRENCY,
  RSS_CACHE_TTL_MS,
  type RssChannelCacheEntry,
  type RssTodayCache,
  type RssVideoEntry,
  type TubeShelfState,
} from "../domain";
import {
  getLocalStorageArea,
  getSessionStorageArea,
  type Logger,
  t,
} from "../shared";
import { type BackgroundStore, createBackgroundStore } from "./storage-store";

const DEFAULT_RSS_FETCH_TIMEOUT_MS = 10_000;

export interface RssServiceDeps {
  fetchImpl?: typeof fetch;
  loadState?: () => Promise<TubeShelfState>;
  loadCache?: () => Promise<RssTodayCache>;
  updateCache?: (
    updater: (current: RssTodayCache) => RssTodayCache,
  ) => Promise<RssTodayCache>;
  now?: () => Date;
  concurrency?: number;
  cacheTtlMs?: number;
  fetchTimeoutMs?: number;
  logger?: Logger;
}

export type SingleChannelRssResult =
  | { ok: true; videos: RssVideoEntry[] }
  | { ok: false; error: string };

export interface RssService {
  fetchSingleChannelRss(
    channelId: string,
    options?: { excludeShorts?: boolean; forceRefresh?: boolean },
  ): Promise<SingleChannelRssResult>;
  getTodayRssSummary(options?: {
    forceRefresh?: boolean;
    excludeShorts?: boolean;
  }): Promise<KstTodaySummary>;
}

interface BatchFetchResult {
  cache: RssTodayCache;
  failedChannelCount: number;
}

/**
 * Creates the background RSS fetching service with concurrency 5 and 15-minute local caching.
 */
export function createRssService(deps?: RssServiceDeps): RssService {
  let defaultStore: BackgroundStore | null = null;
  function getDefaultStore(): BackgroundStore {
    if (!defaultStore) {
      defaultStore = createBackgroundStore({
        local: getLocalStorageArea(),
        session: getSessionStorageArea(),
      });
    }
    return defaultStore;
  }

  const fetchImpl = deps?.fetchImpl ?? fetch;
  const loadCurrentState =
    deps?.loadState ?? (() => getDefaultStore().loadState());
  const loadCurrentCache =
    deps?.loadCache ?? (() => getDefaultStore().loadRssCache());
  const updateCurrentCache =
    deps?.updateCache ??
    ((updater) => getDefaultStore().updateRssCache(updater));
  const getNow = deps?.now ?? (() => new Date());
  const concurrency = Math.max(
    1,
    Math.floor(deps?.concurrency ?? RSS_BATCH_CONCURRENCY),
  );
  const cacheTtlMs = deps?.cacheTtlMs ?? RSS_CACHE_TTL_MS;
  const fetchTimeoutMs = deps?.fetchTimeoutMs ?? DEFAULT_RSS_FETCH_TIMEOUT_MS;
  const logger = deps?.logger;

  let inFlightBatch: {
    fingerprint: string;
    promise: Promise<BatchFetchResult>;
  } | null = null;

  async function fetchChannelXmlEntries(
    channelId: string,
  ): Promise<
    { ok: true; entries: RssVideoEntry[] } | { ok: false; error: string }
  > {
    const feedUrl = buildChannelRssFeedUrl(channelId);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => {
      controller.abort();
    }, fetchTimeoutMs);

    try {
      const response = await fetchImpl(feedUrl, {
        signal: controller.signal,
        credentials: "omit",
      });
      if (!response.ok) {
        await logger?.warn("Channel RSS fetch returned non-OK status", {
          channelId,
          status: response.status,
        });
        return {
          ok: false,
          error: t("errRssHttpStatus", response.status),
        };
      }
      const xml = await response.text();
      return {
        ok: true,
        entries: parseYouTubeRssXml(xml, channelId),
      };
    } catch (error) {
      const logMsg =
        error instanceof Error ? error.message : "RSS fetch network error";
      await logger?.warn("Channel RSS fetch threw an error", {
        channelId,
        error: logMsg,
      });
      return { ok: false, error: t("errRssNetwork") };
    } finally {
      clearTimeout(timeoutId);
    }
  }

  async function fetchSingleChannelRss(
    channelId: string,
    options?: { excludeShorts?: boolean; forceRefresh?: boolean },
  ): Promise<SingleChannelRssResult> {
    if (!isValidChannelId(channelId)) {
      return { ok: false, error: t("errInvalidChannelId") };
    }
    const state = await loadCurrentState();
    const excludeShorts =
      options?.excludeShorts ?? state.preferences.excludeShortsByDefault;
    const nowDate = getNow();

    if (!options?.forceRefresh) {
      const cache = await loadCurrentCache();
      const cached = cache.entries[channelId];
      if (
        isRssCacheEntryFresh(cached, nowDate.getTime(), cacheTtlMs) &&
        cached
      ) {
        const videos = filterRssEntries(cached.videos, { excludeShorts });
        await logger?.debug("Served single channel RSS from cache", {
          channelId,
          cachedCount: cached.videos.length,
          returned: videos.length,
          excludeShorts,
        });
        return { ok: true, videos };
      }
    }

    const fetched = await fetchChannelXmlEntries(channelId);
    if (!fetched.ok) {
      return fetched;
    }

    const fetchedAt = getNow().toISOString();
    await updateCurrentCache((current) => ({
      entries: {
        ...current.entries,
        [channelId]: {
          channelId,
          fetchedAt,
          videos: fetched.entries,
        },
      },
    }));

    const videos = filterRssEntries(fetched.entries, { excludeShorts });
    await logger?.info("Fetched channel RSS videos", {
      channelId,
      totalParsed: fetched.entries.length,
      returned: videos.length,
      excludeShorts,
    });
    return { ok: true, videos };
  }

  async function executeBatchFetch(
    state: TubeShelfState,
    initialCache: RssTodayCache,
    trackedChannelIds: readonly string[],
    forceRefresh: boolean,
  ): Promise<BatchFetchResult> {
    const nowMs = getNow().getTime();
    const channelsToFetch = forceRefresh
      ? [...trackedChannelIds]
      : trackedChannelIds.filter(
          (id) =>
            !isRssCacheEntryFresh(initialCache.entries[id], nowMs, cacheTtlMs),
        );

    const validChannelIds = new Set(state.channels.map((ch) => ch.id));
    const hasStaleDeletedChannels = Object.keys(initialCache.entries).some(
      (id) => !validChannelIds.has(id),
    );

    if (channelsToFetch.length === 0) {
      if (hasStaleDeletedChannels) {
        const pruned = await updateCurrentCache((current) =>
          pruneRssTodayCache(current, validChannelIds),
        );
        return { cache: pruned, failedChannelCount: 0 };
      }
      return { cache: initialCache, failedChannelCount: 0 };
    }

    const fetchedEntries = new Map<string, RssChannelCacheEntry>();
    let failedChannelCount = 0;
    let cursor = 0;
    const workerCount = Math.min(concurrency, channelsToFetch.length);

    async function runWorker(): Promise<void> {
      while (cursor < channelsToFetch.length) {
        const idx = cursor;
        cursor += 1;
        const channelId = channelsToFetch[idx];
        if (!channelId) {
          continue;
        }
        const fetched = await fetchChannelXmlEntries(channelId);
        if (!fetched.ok) {
          failedChannelCount += 1;
          continue;
        }
        fetchedEntries.set(channelId, {
          channelId,
          fetchedAt: getNow().toISOString(),
          videos: fetched.entries,
        });
      }
    }

    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

    const nextCache = await updateCurrentCache((current) => {
      const pruned = pruneRssTodayCache(current, validChannelIds);
      const nextEntries: Record<string, RssChannelCacheEntry> = {
        ...pruned.entries,
      };
      for (const [channelId, entry] of fetchedEntries) {
        nextEntries[channelId] = entry;
      }
      return { entries: nextEntries };
    });

    await logger?.info("Completed RSS today batch fetch", {
      trackedCount: trackedChannelIds.length,
      fetchedCount: channelsToFetch.length,
      succeededCount: fetchedEntries.size,
      failedChannelCount,
      forceRefresh,
    });

    return { cache: nextCache, failedChannelCount };
  }

  async function getTodayRssSummary(options?: {
    forceRefresh?: boolean;
    excludeShorts?: boolean;
  }): Promise<KstTodaySummary> {
    const state = await loadCurrentState();
    const excludeShorts =
      options?.excludeShorts ?? state.preferences.excludeShortsByDefault;
    const trackedChannelIds = getTrackedRssChannelIds(state);
    const forceRefresh = options?.forceRefresh ?? false;
    const fingerprint = trackedChannelIds.join(",");

    let batchResult: BatchFetchResult;
    if (!forceRefresh && inFlightBatch?.fingerprint === fingerprint) {
      batchResult = await inFlightBatch.promise;
    } else {
      const initialCache = await loadCurrentCache();
      const promise = executeBatchFetch(
        state,
        initialCache,
        trackedChannelIds,
        forceRefresh,
      );
      if (!forceRefresh) {
        inFlightBatch = { fingerprint, promise };
      }
      try {
        batchResult = await promise;
      } finally {
        if (!forceRefresh && inFlightBatch?.promise === promise) {
          inFlightBatch = null;
        }
      }
    }

    return buildKstTodaySummary(state, batchResult.cache, {
      now: getNow(),
      excludeShorts,
      failedChannelCount: batchResult.failedChannelCount,
    });
  }

  return {
    fetchSingleChannelRss,
    getTodayRssSummary,
  };
}
