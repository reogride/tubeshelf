import { describe, expect, it } from "vitest";
import {
  buildKstTodaySummary,
  createCategory,
  createDefaultState,
  filterKstTodayVideos,
  filterTodayKstRssEntries,
  formatKstTime,
  getKstDateKey,
  getTrackedRssChannelIds,
  isPublishedTodayKst,
  isRssCacheEntryFresh,
  parseRssTodayCache,
  pruneRssTodayCache,
  RSS_CACHE_TTL_MS,
  type RssTodayCache,
  type RssVideoEntry,
  reconcileSubscriptions,
  setChannelCategories,
  type TubeShelfState,
  toggleCategoryRssTrack,
  toggleChannelFavorite,
} from "../src/domain";

function buildTestState(): TubeShelfState {
  let state = createDefaultState();
  state = reconcileSubscriptions(
    state,
    [
      {
        id: "UC_fav_0001",
        name: "개발바닥",
        handle: "@devbadak",
        url: "https://www.youtube.com/@devbadak",
        avatarUrl: "",
      },
      {
        id: "UC_trk_0002",
        name: "노마드 코더",
        handle: "@nomadcoders",
        url: "https://www.youtube.com/@nomadcoders",
        avatarUrl: "",
      },
      {
        id: "UC_off_0003",
        name: "미추적 채널",
        handle: "@untracked",
        url: "https://www.youtube.com/@untracked",
        avatarUrl: "",
      },
    ],
    "2026-12-01T00:00:00.000Z",
  ).nextState;

  const c1 = createCategory(state, { name: "AI 뉴스" });
  if (c1.ok) state = c1.value;
  const c2 = createCategory(state, { name: "취미" });
  if (c2.ok) state = c2.value;

  const favCatId = state.categories[0]?.id ?? "";
  const offCatId = state.categories[1]?.id ?? "";

  const t1 = toggleCategoryRssTrack(state, favCatId, true);
  if (t1.ok) state = t1.value;

  const f1 = toggleChannelFavorite(state, "UC_fav_0001");
  if (f1.ok) state = f1.value;

  const a1 = setChannelCategories(state, "UC_fav_0001", [favCatId]);
  if (a1.ok) state = a1.value;
  const a2 = setChannelCategories(state, "UC_trk_0002", [favCatId]);
  if (a2.ok) state = a2.value;
  const a3 = setChannelCategories(state, "UC_off_0003", [offCatId]);
  if (a3.ok) state = a3.value;

  return state;
}

describe("KST today filter and RSS aggregation", () => {
  it("computes Asia/Seoul calendar date keys across UTC midnight boundaries regardless of host timezone", () => {
    // 2026-12-06T14:59:59Z === 2026-12-06 23:59:59 KST
    expect(getKstDateKey("2026-12-06T14:59:59Z")).toBe("2026-12-06");
    // 2026-12-06T15:00:00Z === 2026-12-07 00:00:00 KST
    expect(getKstDateKey("2026-12-06T15:00:00Z")).toBe("2026-12-07");
    // 2026-12-07T14:59:59Z === 2026-12-07 23:59:59 KST
    expect(getKstDateKey("2026-12-07T14:59:59Z")).toBe("2026-12-07");
    // 2026-12-07T15:00:00Z === 2026-12-08 00:00:00 KST
    expect(getKstDateKey("2026-12-07T15:00:00Z")).toBe("2026-12-08");

    // Offset timestamps: 2026-12-06T20:00:00-05:00 === 2026-12-07T01:00:00Z === 2026-12-07 10:00:00 KST
    expect(getKstDateKey("2026-12-06T20:00:00-05:00")).toBe("2026-12-07");
    expect(formatKstTime("2026-12-06T20:00:00-05:00")).toBe("10:00 KST");

    expect(getKstDateKey("")).toBeNull();
    expect(getKstDateKey("not-a-date")).toBeNull();
    expect(formatKstTime("invalid")).toBe("");
  });

  it("checks isPublishedTodayKst accurately around 00:00~23:59 KST", () => {
    const now = "2026-12-07T03:00:00Z"; // 2026-12-07 12:00 KST
    expect(isPublishedTodayKst("2026-12-06T14:59:59Z", now)).toBe(false);
    expect(isPublishedTodayKst("2026-12-06T15:00:00Z", now)).toBe(true);
    expect(isPublishedTodayKst("2026-12-07T14:59:59Z", now)).toBe(true);
    expect(isPublishedTodayKst("2026-12-07T15:00:00Z", now)).toBe(false);
    expect(isPublishedTodayKst("invalid", now)).toBe(false);
  });

  it("filters today's KST entries, excludes Shorts by default, deduplicates, and sorts newest first", () => {
    const now = new Date("2026-12-07T12:00:00Z"); // 21:00 KST
    const entries: RssVideoEntry[] = [
      {
        videoId: "vidOld00001",
        channelId: "UC_fav_0001",
        title: "Yesterday KST",
        url: "https://www.youtube.com/watch?v=vidOld00001",
        publishedAt: "2026-12-06T14:59:00Z",
        isShort: false,
      },
      {
        videoId: "vidToday001",
        channelId: "UC_fav_0001",
        title: "Earlier Today",
        url: "https://www.youtube.com/watch?v=vidToday001",
        publishedAt: "2026-12-06T16:00:00Z",
        isShort: false,
      },
      {
        videoId: "vidShort002",
        channelId: "UC_fav_0001",
        title: "Today Short #shorts",
        url: "https://www.youtube.com/watch?v=vidShort002",
        publishedAt: "2026-12-07T02:00:00Z",
        isShort: true,
      },
      {
        videoId: "vidToday003",
        channelId: "UC_fav_0001",
        title: "Latest Today",
        url: "https://www.youtube.com/watch?v=vidToday003",
        publishedAt: "2026-12-07T05:00:00Z",
        isShort: false,
      },
      {
        videoId: "vidToday003",
        channelId: "UC_fav_0001",
        title: "Duplicate Latest Today",
        url: "https://www.youtube.com/watch?v=vidToday003",
        publishedAt: "2026-12-07T05:00:00Z",
        isShort: false,
      },
    ];

    expect(
      filterTodayKstRssEntries(entries, { now }).map((v) => v.videoId),
    ).toEqual(["vidToday003", "vidToday001"]);

    expect(
      filterTodayKstRssEntries(entries, { now, excludeShorts: false }).map(
        (v) => v.videoId,
      ),
    ).toEqual(["vidToday003", "vidShort002", "vidToday001"]);
  });

  it("selects only favorite channels and trackRssToday category channels", () => {
    const state = buildTestState();
    expect(getTrackedRssChannelIds(state)).toEqual([
      "UC_fav_0001",
      "UC_trk_0002",
    ]);
  });

  it("validates 15-minute cache TTL boundaries and parses/prunes raw cache safely", () => {
    const baseMs = Date.parse("2026-12-07T10:00:00.000Z");
    const entry = {
      channelId: "UC_fav_0001",
      fetchedAt: "2026-12-07T10:00:00.000Z",
      videos: [],
    };

    expect(isRssCacheEntryFresh(undefined, baseMs)).toBe(false);
    expect(isRssCacheEntryFresh(entry, baseMs + RSS_CACHE_TTL_MS - 1)).toBe(
      true,
    );
    expect(isRssCacheEntryFresh(entry, baseMs + RSS_CACHE_TTL_MS)).toBe(false);
    expect(isRssCacheEntryFresh(entry, baseMs - 1000)).toBe(false);

    const parsed = parseRssTodayCache({
      entries: {
        UC_fav_0001: {
          channelId: "UC_fav_0001",
          fetchedAt: "2026-12-07T10:00:00.000Z",
          videos: [
            {
              videoId: "vidToday001",
              channelId: "UC_fav_0001",
              title: "Hello",
              url: "https://www.youtube.com/watch?v=vidToday001",
              publishedAt: "2026-12-07T01:00:00.000Z",
              isShort: false,
            },
            { bad: true },
          ],
        },
        invalid_key: {
          channelId: "invalid_key",
          fetchedAt: "2026-12-07T10:00:00.000Z",
          videos: [],
        },
      },
    });
    expect(Object.keys(parsed.entries)).toEqual(["UC_fav_0001"]);
    expect(parsed.entries.UC_fav_0001?.videos).toHaveLength(1);

    const pruned = pruneRssTodayCache(parsed, new Set(["UC_other_999"]));
    expect(pruned.entries).toEqual({});
  });

  it("builds KstTodaySummary counts and filters by favorites, tracked categories, specific category, and chosung", () => {
    const state = buildTestState();
    const trackedCatId = state.categories[0]?.id ?? "";
    const untrackedCatId = state.categories[1]?.id ?? "";

    const cache: RssTodayCache = {
      entries: {
        UC_fav_0001: {
          channelId: "UC_fav_0001",
          fetchedAt: "2026-12-07T06:00:00.000Z",
          videos: [
            {
              videoId: "vidFav00001",
              channelId: "UC_fav_0001",
              title: "타입스크립트 실전 패턴",
              url: "https://www.youtube.com/watch?v=vidFav00001",
              publishedAt: "2026-12-07T04:00:00.000Z",
              isShort: false,
            },
            {
              videoId: "vidFavShrt2",
              channelId: "UC_fav_0001",
              title: "쇼츠 팁",
              url: "https://www.youtube.com/watch?v=vidFavShrt2",
              publishedAt: "2026-12-07T03:00:00.000Z",
              isShort: true,
            },
          ],
        },
        UC_trk_0002: {
          channelId: "UC_trk_0002",
          fetchedAt: "2026-12-07T06:05:00.000Z",
          videos: [
            {
              videoId: "vidTrk00003",
              channelId: "UC_trk_0002",
              title: "AI 에이전트 가이드",
              url: "https://www.youtube.com/watch?v=vidTrk00003",
              publishedAt: "2026-12-07T05:00:00.000Z",
              isShort: false,
            },
          ],
        },
        UC_off_0003: {
          channelId: "UC_off_0003",
          fetchedAt: "2026-12-07T06:05:00.000Z",
          videos: [
            {
              videoId: "vidOff00004",
              channelId: "UC_off_0003",
              title: "미추적 영상",
              url: "https://www.youtube.com/watch?v=vidOff00004",
              publishedAt: "2026-12-07T05:30:00.000Z",
              isShort: false,
            },
          ],
        },
      },
    };

    const summary = buildKstTodaySummary(state, cache, {
      now: "2026-12-07T10:00:00.000Z",
      excludeShorts: true,
      failedChannelCount: 1,
    });

    expect(summary.kstDate).toBe("2026-12-07");
    expect(summary.fetchedAt).toBe("2026-12-07T06:05:00.000Z");
    expect(summary.failedChannelCount).toBe(1);
    expect(summary.channelCounts).toEqual({
      UC_fav_0001: 1,
      UC_trk_0002: 1,
    });
    expect(summary.categoryCounts).toEqual({
      [trackedCatId]: 2,
    });
    expect(summary.videos.map((v) => v.videoId)).toEqual([
      "vidTrk00003",
      "vidFav00001",
    ]);

    expect(
      filterKstTodayVideos(summary.videos, state, { kind: "favorites" }).map(
        (v) => v.videoId,
      ),
    ).toEqual(["vidFav00001"]);

    expect(
      filterKstTodayVideos(summary.videos, state, {
        kind: "tracked_categories",
      }).map((v) => v.videoId),
    ).toEqual(["vidTrk00003", "vidFav00001"]);

    expect(
      filterKstTodayVideos(summary.videos, state, {
        kind: "category",
        categoryId: untrackedCatId,
      }),
    ).toEqual([]);

    expect(
      filterKstTodayVideos(
        summary.videos,
        state,
        { kind: "tracked_categories" },
        { keyword: "ㄴㅁ" },
      ).map((v) => v.videoId),
    ).toEqual(["vidTrk00003"]);
  });
});
