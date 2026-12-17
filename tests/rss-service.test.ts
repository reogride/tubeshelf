import { describe, expect, it } from "vitest";
import { createRssService } from "../src/background/rss-service";
import {
  createCategory,
  createDefaultState,
  type RssTodayCache,
  reconcileSubscriptions,
  setChannelCategories,
  type TubeShelfState,
  toggleCategoryRssTrack,
  toggleChannelFavorite,
} from "../src/domain";

function buildRssXml(
  channelId: string,
  videoId: string,
  publishedAt: string,
): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <yt:videoId>${videoId}</yt:videoId>
    <yt:channelId>${channelId}</yt:channelId>
    <title>Video ${videoId}</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=${videoId}"/>
    <published>${publishedAt}</published>
  </entry>
</feed>`;
}

function createManyTrackedState(trackedCount: number): TubeShelfState {
  let state = createDefaultState();
  const scanned = [];
  for (let i = 0; i < trackedCount; i += 1) {
    scanned.push({
      id: `UC_trk_${String(i).padStart(4, "0")}`,
      name: `Tracked ${i}`,
      handle: `@trk${i}`,
      url: `https://www.youtube.com/@trk${i}`,
      avatarUrl: "",
    });
  }
  scanned.push({
    id: "UC_untracked_9999",
    name: "Untracked",
    handle: "@untracked",
    url: "https://www.youtube.com/@untracked",
    avatarUrl: "",
  });

  state = reconcileSubscriptions(
    state,
    scanned,
    "2026-12-01T00:00:00.000Z",
  ).nextState;

  const catRes = createCategory(state, { name: "Tracked Cat" });
  if (catRes.ok) state = catRes.value;
  const catId = state.categories[0]?.id ?? "";
  const trackRes = toggleCategoryRssTrack(state, catId, true);
  if (trackRes.ok) state = trackRes.value;

  for (let i = 0; i < trackedCount; i += 1) {
    const chId = `UC_trk_${String(i).padStart(4, "0")}`;
    if (i < 2) {
      const favRes = toggleChannelFavorite(state, chId);
      if (favRes.ok) state = favRes.value;
    } else {
      const assignRes = setChannelCategories(state, chId, [catId]);
      if (assignRes.ok) state = assignRes.value;
    }
  }

  return state;
}

describe("background RSS batch service", () => {
  it("fetches only favorites & tracked categories with concurrency limit 5 and 15-min cache", async () => {
    const state = createManyTrackedState(12);
    let cache: RssTodayCache = { entries: {} };
    let nowMs = Date.parse("2026-12-07T05:00:00.000Z");

    let inFlight = 0;
    let maxInFlight = 0;
    const requestedUrls: string[] = [];

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      requestedUrls.push(url);
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);

      await new Promise((resolve) => setTimeout(resolve, 10));
      inFlight -= 1;

      const parsed = new URL(url);
      const channelId = parsed.searchParams.get("channel_id") ?? "";
      const suffix = channelId.slice(-4);
      return new Response(
        buildRssXml(channelId, `vid_${suffix}001`, "2026-12-07T03:00:00.000Z"),
        { status: 200 },
      );
    };

    const service = createRssService({
      fetchImpl: mockFetch,
      loadState: async () => state,
      loadCache: async () => cache,
      updateCache: async (updater) => {
        cache = updater(cache);
        return cache;
      },
      now: () => new Date(nowMs),
      concurrency: 5,
    });

    const summary1 = await service.getTodayRssSummary();
    expect(summary1.trackedChannelIds).toHaveLength(12);
    expect(summary1.videos).toHaveLength(12);
    expect(maxInFlight).toBe(5);
    expect(requestedUrls.some((url) => url.includes("UC_untracked_9999"))).toBe(
      false,
    );

    // Within 15-minute cache: 0 additional fetch calls
    const countAfterFirst = requestedUrls.length;
    nowMs += 10 * 60 * 1000;
    const summary2 = await service.getTodayRssSummary();
    expect(requestedUrls.length).toBe(countAfterFirst);
    expect(summary2.videos).toHaveLength(12);

    // Manual forceRefresh bypasses fresh cache
    await service.getTodayRssSummary({ forceRefresh: true });
    expect(requestedUrls.length).toBe(countAfterFirst + 12);

    // After 15 minutes expire, automatic refresh fetches again
    nowMs += 16 * 60 * 1000;
    await service.getTodayRssSummary();
    expect(requestedUrls.length).toBe(countAfterFirst + 24);
  });

  it("handles partial channel failures gracefully and caches single-channel RSS", async () => {
    const state = createManyTrackedState(3);
    let cache: RssTodayCache = { entries: {} };
    let fetchCount = 0;

    const mockFetch: typeof fetch = async (input) => {
      fetchCount += 1;
      const url = typeof input === "string" ? input : input.toString();
      const channelId = new URL(url).searchParams.get("channel_id") ?? "";
      if (channelId === "UC_trk_0001") {
        return new Response("Server Error", { status: 500 });
      }
      const suffix = channelId.slice(-4);
      return new Response(
        buildRssXml(channelId, `vid_${suffix}001`, "2026-12-07T02:00:00.000Z"),
        { status: 200 },
      );
    };

    const service = createRssService({
      fetchImpl: mockFetch,
      loadState: async () => state,
      loadCache: async () => cache,
      updateCache: async (updater) => {
        cache = updater(cache);
        return cache;
      },
      now: () => new Date("2026-12-07T06:00:00.000Z"),
    });

    const summary = await service.getTodayRssSummary();
    expect(summary.failedChannelCount).toBe(1);
    expect(summary.videos).toHaveLength(2);
    expect(fetchCount).toBe(3);

    // Single-channel fetch uses warm cache for UC_trk_0000
    const singleCached = await service.fetchSingleChannelRss("UC_trk_0000");
    expect(singleCached.ok).toBe(true);
    expect(fetchCount).toBe(3);

    // Single-channel error propagates cleanly
    const singleFailed = await service.fetchSingleChannelRss("UC_trk_0001");
    expect(singleFailed).toEqual({
      ok: false,
      error: "RSS 불러오기 실패 (HTTP 500)",
    });
  });
});
