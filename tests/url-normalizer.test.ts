import { describe, expect, it } from "vitest";
import {
  buildCanonicalVideoUrl,
  type CollectedVideoItem,
  clampAutoLoadTarget,
  classifyCollectorPage,
  deduplicateVideos,
  extractYouTubeVideoId,
  filterCollectedVideos,
  formatVideosForCopy,
  isShortVideoTitle,
  isShortVideoUrl,
  isValidYouTubeVideoId,
  MAX_AUTO_LOAD_VIDEOS,
  normalizeYouTubeVideoUrl,
  splitVideoChunks,
  takeTopVideos,
} from "../src/domain";

function makeVideo(
  index: number,
  overrides: Partial<CollectedVideoItem> = {},
): CollectedVideoItem {
  const padded = String(index).padStart(3, "0");
  const videoId = overrides.videoId ?? `VidId_${padded}00`;
  return {
    videoId,
    title: overrides.title ?? `Video Title ${index}`,
    url:
      overrides.url ??
      `https://www.youtube.com/watch?v=${videoId}&pp=ygUXdGVzdA%3D%3D&t=15s&index=${index}`,
    channelName: overrides.channelName ?? "Test Channel",
    isShort: overrides.isShort ?? false,
    isAd: overrides.isAd ?? false,
    isLive: overrides.isLive ?? false,
  };
}

describe("url-normalizer domain helpers", () => {
  it("validates 11-character YouTube video IDs", () => {
    expect(isValidYouTubeVideoId("dQw4w9WgXcQ")).toBe(true);
    expect(isValidYouTubeVideoId("abc_DEF-123")).toBe(true);
    expect(isValidYouTubeVideoId("short")).toBe(false);
    expect(isValidYouTubeVideoId("tooLongVideoId123")).toBe(false);
    expect(isValidYouTubeVideoId("bad$char1234")).toBe(false);
  });

  it("extracts video IDs across watch, shorts, live, embed, and youtu.be URLs and strips tracking params", () => {
    expect(
      extractYouTubeVideoId(
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ&pp=ygUHdGVzdGluZw%3D%3D&t=42s&index=5&list=PL123",
      ),
    ).toBe("dQw4w9WgXcQ");
    expect(
      extractYouTubeVideoId("/watch?v=abc_DEF-123&feature=share&t=99"),
    ).toBe("abc_DEF-123");
    expect(
      extractYouTubeVideoId(
        "https://m.youtube.com/shorts/sHoRtId1234?feature=share",
      ),
    ).toBe("sHoRtId1234");
    expect(
      extractYouTubeVideoId(
        "https://www.youtube.com/live/LiveId12345?si=track",
      ),
    ).toBe("LiveId12345");
    expect(
      extractYouTubeVideoId("https://youtu.be/YoutuBe1234?t=10&si=xyz"),
    ).toBe("YoutuBe1234");
    expect(
      extractYouTubeVideoId(
        "https://www.youtube.com/embed/EmbedId1234?autoplay=1",
      ),
    ).toBe("EmbedId1234");

    // Rejects non-YouTube domains and malformed inputs
    expect(
      extractYouTubeVideoId("https://example.com/watch?v=dQw4w9WgXcQ"),
    ).toBeNull();
    expect(extractYouTubeVideoId("javascript:alert(1)")).toBeNull();
    expect(extractYouTubeVideoId("")).toBeNull();
  });

  it("normalizes YouTube URLs to canonical watch?v=VIDEO_ID format", () => {
    expect(
      normalizeYouTubeVideoUrl(
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ&pp=abc&t=120s&index=2",
      ),
    ).toBe("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    expect(
      normalizeYouTubeVideoUrl("https://youtu.be/abc_DEF-123?si=tracker"),
    ).toBe("https://www.youtube.com/watch?v=abc_DEF-123");
    expect(buildCanonicalVideoUrl("invalid")).toBe("");
    expect(
      normalizeYouTubeVideoUrl("https://evil.example/watch?v=dQw4w9WgXcQ"),
    ).toBeNull();
  });

  it("detects Shorts URLs and titles", () => {
    expect(isShortVideoUrl("/shorts/dQw4w9WgXcQ")).toBe(true);
    expect(isShortVideoUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe(
      false,
    );
    expect(isShortVideoTitle("Fast tip #Shorts")).toBe(true);
    expect(isShortVideoTitle("Another #short clip")).toBe(true);
    expect(isShortVideoTitle("Long form deep dive")).toBe(false);
  });

  it("classifies collector-supported YouTube pages", () => {
    expect(classifyCollectorPage("/results")).toBe("results");
    expect(classifyCollectorPage("/@nomadcoders/videos")).toBe(
      "channel_videos",
    );
    expect(classifyCollectorPage("/channel/UC1234567890abcdef/videos")).toBe(
      "channel_videos",
    );
    expect(classifyCollectorPage("/playlist")).toBe("playlist");

    expect(classifyCollectorPage("/@nomadcoders/shorts")).toBe("unsupported");
    expect(classifyCollectorPage("/@nomadcoders")).toBe("unsupported");
    expect(classifyCollectorPage("/watch")).toBe("unsupported");
    expect(classifyCollectorPage("/")).toBe("unsupported");
  });

  it("deduplicates videos by ID, preserves first-seen order, and merges missing metadata", () => {
    const items: CollectedVideoItem[] = [
      {
        videoId: "dQw4w9WgXcQ",
        title: "",
        url: "/watch?v=dQw4w9WgXcQ&pp=1",
        channelName: "",
        isShort: false,
        isAd: true,
        isLive: false,
      },
      {
        videoId: "invalid_id",
        title: "Skip me",
        url: "/watch?v=invalid",
        channelName: "",
        isShort: false,
        isAd: false,
        isLive: false,
      },
      {
        videoId: "dQw4w9WgXcQ",
        title: "  Merged   Title ",
        url: "/watch?v=dQw4w9WgXcQ&t=99",
        channelName: "Main Channel",
        isShort: false,
        isAd: false,
        isLive: false,
      },
      makeVideo(2, { videoId: "SecondId123" }),
    ];

    const deduped = deduplicateVideos(items);
    expect(deduped).toHaveLength(2);
    expect(deduped[0]).toEqual({
      videoId: "dQw4w9WgXcQ",
      title: "Merged Title",
      url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      channelName: "Main Channel",
      isShort: false,
      isAd: false,
      isLive: false,
    });
    expect(deduped[1]?.videoId).toBe("SecondId123");
    expect(deduped[1]?.url).toBe("https://www.youtube.com/watch?v=SecondId123");
  });

  it("filters Shorts/ads/live ON by default and supports Korean chosung keyword filter", () => {
    const videos: CollectedVideoItem[] = [
      makeVideo(1, {
        videoId: "Normal00001",
        title: "개발바닥 React 가이드",
        channelName: "개발바닥",
      }),
      makeVideo(2, {
        videoId: "Short000002",
        title: "짧은 팁 #shorts",
        isShort: true,
      }),
      makeVideo(3, {
        videoId: "AdVideo0003",
        title: "Sponsored Product",
        isAd: true,
      }),
      makeVideo(4, {
        videoId: "LiveVid0004",
        title: "Live Coding Stream",
        isLive: true,
      }),
    ];

    expect(filterCollectedVideos(videos).map((v) => v.videoId)).toEqual([
      "Normal00001",
    ]);

    expect(
      filterCollectedVideos(videos, {
        excludeShorts: false,
        excludeAds: false,
        excludeLive: false,
      }).map((v) => v.videoId),
    ).toEqual(["Normal00001", "Short000002", "AdVideo0003", "LiveVid0004"]);

    expect(
      filterCollectedVideos(videos, { keyword: "ㄱㅂㅂㄷ" }).map(
        (v) => v.videoId,
      ),
    ).toEqual(["Normal00001"]);
  });

  it("splits lists into 50-item chunks, supports top-N slicing, and clamps auto-load cap at 500", () => {
    const items = Array.from({ length: 125 }, (_, i) => makeVideo(i + 1));

    expect(takeTopVideos(items, 10)).toHaveLength(10);
    expect(takeTopVideos(items, 20)).toHaveLength(20);
    expect(takeTopVideos(items, 0)).toHaveLength(0);

    const chunks = splitVideoChunks(items);
    expect(chunks.map((c) => [c.label, c.items.length])).toEqual([
      ["1~50", 50],
      ["51~100", 50],
      ["101~125", 25],
    ]);
    expect(splitVideoChunks([])).toEqual([]);

    expect(clampAutoLoadTarget(100)).toBe(100);
    expect(clampAutoLoadTarget(999)).toBe(MAX_AUTO_LOAD_VIDEOS);
    expect(clampAutoLoadTarget(0)).toBe(1);
    expect(clampAutoLoadTarget(Number.NaN)).toBe(50);
  });

  it("formats videos in url, title, and markdown modes safely", () => {
    const items: CollectedVideoItem[] = [
      makeVideo(1, {
        videoId: "dQw4w9WgXcQ",
        title: "Intro [2026]   Guide",
      }),
      makeVideo(2, {
        videoId: "abc_DEF-123",
        title: "",
      }),
    ];

    expect(formatVideosForCopy(items, "url")).toBe(
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ\nhttps://www.youtube.com/watch?v=abc_DEF-123",
    );
    expect(formatVideosForCopy(items, "title")).toBe(
      "Intro [2026] Guide - https://www.youtube.com/watch?v=dQw4w9WgXcQ\nhttps://www.youtube.com/watch?v=abc_DEF-123",
    );
    expect(formatVideosForCopy(items, "markdown")).toBe(
      "- [Intro \\[2026\\] Guide](https://www.youtube.com/watch?v=dQw4w9WgXcQ)\n- [https://www.youtube.com/watch?v=abc_DEF-123](https://www.youtube.com/watch?v=abc_DEF-123)",
    );
  });
});
