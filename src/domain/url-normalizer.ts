import { matchesSearchQuery } from "./chosung";
import { isValidChannelId } from "./storage-schema";

export const NOTEBOOKLM_CHUNK_SIZE = 50;
export const MAX_AUTO_LOAD_VIDEOS = 500;
export const AUTO_LOAD_PRESETS = [50, 100, 200, 500] as const;

export type CollectorPageKind =
  | "results"
  | "channel_videos"
  | "playlist"
  | "unsupported";

export type VideoCopyFormat = "url" | "title" | "markdown";

export interface CollectedVideoItem {
  videoId: string;
  title: string;
  url: string;
  channelName: string;
  isShort: boolean;
  isAd: boolean;
  isLive: boolean;
}

export interface CollectorPageSnapshot {
  pageKind: CollectorPageKind;
  pageUrl: string;
  pageTitle: string;
  videos: CollectedVideoItem[];
  isAutoLoading: boolean;
  autoLoadTarget: number | null;
}

export interface VideoFilterOptions {
  excludeShorts?: boolean;
  excludeAds?: boolean;
  excludeLive?: boolean;
  keyword?: string;
}

export interface VideoChunk<T = CollectedVideoItem> {
  index: number;
  start: number;
  end: number;
  label: string;
  items: T[];
}

const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
const SHORTS_TAG_PATTERN = /(^|\s)#shorts?\b/i;

const YOUTUBE_VIDEO_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
  "www.youtu.be",
]);

function parseYouTubeUrl(rawUrl: string): {
  host: string;
  url: URL;
} | null {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return null;
  }

  try {
    if (/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmed)) {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        return null;
      }
      const host = parsed.hostname.toLowerCase();
      if (!YOUTUBE_VIDEO_HOSTS.has(host)) {
        return null;
      }
      return { host, url: parsed };
    }

    if (trimmed.startsWith("//")) {
      const parsed = new URL(`https:${trimmed}`);
      const host = parsed.hostname.toLowerCase();
      if (!YOUTUBE_VIDEO_HOSTS.has(host)) {
        return null;
      }
      return { host, url: parsed };
    }

    const relative = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
    const parsed = new URL(`https://www.youtube.com${relative}`);
    return { host: "www.youtube.com", url: parsed };
  } catch {
    return null;
  }
}

/**
 * Checks whether a candidate string is an 11-character YouTube video ID.
 */
export function isValidYouTubeVideoId(value: string): boolean {
  return VIDEO_ID_PATTERN.test(value.trim());
}

/**
 * Extracts a canonical 11-character YouTube video ID from watch, shorts, live, embed, or youtu.be URLs.
 */
export function extractYouTubeVideoId(rawUrl: string): string | null {
  const parsedInfo = parseYouTubeUrl(rawUrl);
  if (!parsedInfo) {
    return null;
  }

  const { host, url } = parsedInfo;
  const segments = url.pathname
    .split("/")
    .filter((segment) => segment.length > 0);

  if (host === "youtu.be" || host === "www.youtu.be") {
    const candidate = segments[0] ?? "";
    return isValidYouTubeVideoId(candidate) ? candidate : null;
  }

  const first = segments[0] ?? "";
  if (first === "watch" || first === "") {
    const vParam = url.searchParams.get("v")?.trim() ?? "";
    return isValidYouTubeVideoId(vParam) ? vParam : null;
  }

  if (
    first === "shorts" ||
    first === "live" ||
    first === "embed" ||
    first === "v"
  ) {
    const candidate = segments[1]?.trim() ?? "";
    return isValidYouTubeVideoId(candidate) ? candidate : null;
  }

  const fallbackV = url.searchParams.get("v")?.trim() ?? "";
  return isValidYouTubeVideoId(fallbackV) ? fallbackV : null;
}

/**
 * Detects whether a URL points to a YouTube Shorts route (`/shorts/<id>`).
 */
export function isShortVideoUrl(rawUrl: string): boolean {
  const parsedInfo = parseYouTubeUrl(rawUrl);
  if (!parsedInfo) {
    return false;
  }
  if (parsedInfo.host === "youtu.be" || parsedInfo.host === "www.youtu.be") {
    return false;
  }
  const first =
    parsedInfo.url.pathname.split("/").find((segment) => segment.length > 0) ??
    "";
  return first.toLowerCase() === "shorts";
}

/**
 * Detects whether a video title explicitly carries `#shorts` / `#short`.
 */
export function isShortVideoTitle(title: string): boolean {
  return SHORTS_TAG_PATTERN.test(title);
}

/**
 * Builds a clean canonical YouTube watch URL (`https://www.youtube.com/watch?v=VIDEO_ID`).
 */
export function buildCanonicalVideoUrl(videoId: string): string {
  const trimmed = videoId.trim();
  if (!isValidYouTubeVideoId(trimmed)) {
    return "";
  }
  return `https://www.youtube.com/watch?v=${trimmed}`;
}

/**
 * Normalizes any supported YouTube video URL by stripping tracking/playback parameters.
 */
export function normalizeYouTubeVideoUrl(rawUrl: string): string | null {
  const videoId = extractYouTubeVideoId(rawUrl);
  if (!videoId) {
    return null;
  }
  return buildCanonicalVideoUrl(videoId);
}

/**
 * Classifies whether a YouTube pathname supports the NotebookLM link collector.
 */
export function classifyCollectorPage(pathname: string): CollectorPageKind {
  const cleanPath = pathname.split(/[?#]/)[0] ?? "";
  const segments = cleanPath.split("/").filter((seg) => seg.length > 0);
  const first = segments[0] ?? "";
  const second = segments[1] ?? "";
  const third = segments[2] ?? "";

  if (first === "results") {
    return "results";
  }

  if (first === "playlist") {
    return "playlist";
  }

  if (first.startsWith("@") && first.length > 1) {
    return second.toLowerCase() === "videos" ? "channel_videos" : "unsupported";
  }

  if (
    (first === "channel" || first === "c" || first === "user") &&
    second.length > 0
  ) {
    if (first === "channel" && !isValidChannelId(second)) {
      return "unsupported";
    }
    return third.toLowerCase() === "videos" ? "channel_videos" : "unsupported";
  }

  return "unsupported";
}

/**
 * Normalizes URLs and deduplicates collected videos by video ID while preserving first-seen order.
 */
export function deduplicateVideos(
  videos: readonly CollectedVideoItem[],
): CollectedVideoItem[] {
  const byId = new Map<string, CollectedVideoItem>();

  for (const item of videos) {
    const rawId = item.videoId.trim();
    const resolvedId = isValidYouTubeVideoId(rawId)
      ? rawId
      : extractYouTubeVideoId(item.url);
    if (!resolvedId) {
      continue;
    }

    const canonicalUrl = buildCanonicalVideoUrl(resolvedId);
    const cleanTitle = item.title.replace(/\s+/g, " ").trim();
    const cleanChannel = item.channelName.replace(/\s+/g, " ").trim();
    const isShort =
      item.isShort ||
      isShortVideoUrl(item.url) ||
      isShortVideoTitle(cleanTitle);

    const existing = byId.get(resolvedId);
    if (!existing) {
      byId.set(resolvedId, {
        videoId: resolvedId,
        title: cleanTitle,
        url: canonicalUrl,
        channelName: cleanChannel,
        isShort,
        isAd: item.isAd,
        isLive: item.isLive,
      });
      continue;
    }

    byId.set(resolvedId, {
      videoId: resolvedId,
      title: existing.title || cleanTitle,
      url: canonicalUrl,
      channelName: existing.channelName || cleanChannel,
      isShort: existing.isShort || isShort,
      isAd: existing.isAd && item.isAd,
      isLive: existing.isLive || item.isLive,
    });
  }

  return Array.from(byId.values());
}

/**
 * Filters collected videos by Shorts/ad/live flags and keyword/Korean chosung query.
 */
export function filterCollectedVideos(
  videos: readonly CollectedVideoItem[],
  options?: VideoFilterOptions,
): CollectedVideoItem[] {
  const excludeShorts = options?.excludeShorts ?? true;
  const excludeAds = options?.excludeAds ?? true;
  const excludeLive = options?.excludeLive ?? true;
  const keyword = options?.keyword?.trim() ?? "";

  return videos.filter((video) => {
    if (excludeShorts && (video.isShort || isShortVideoTitle(video.title))) {
      return false;
    }
    if (excludeAds && video.isAd) {
      return false;
    }
    if (excludeLive && video.isLive) {
      return false;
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

/**
 * Takes up to the top N items from a list.
 */
export function takeTopVideos<T>(items: readonly T[], count: number): T[] {
  if (!Number.isFinite(count) || count <= 0) {
    return [];
  }
  return items.slice(0, Math.floor(count));
}

/**
 * Splits a list into sequential chunks (default 50 items per NotebookLM source limit).
 */
export function splitVideoChunks<T>(
  items: readonly T[],
  chunkSize: number = NOTEBOOKLM_CHUNK_SIZE,
): VideoChunk<T>[] {
  if (items.length === 0) {
    return [];
  }
  const safeSize =
    Number.isFinite(chunkSize) && chunkSize >= 1 ? Math.floor(chunkSize) : 1;
  const chunks: VideoChunk<T>[] = [];

  for (let offset = 0; offset < items.length; offset += safeSize) {
    const slice = items.slice(offset, offset + safeSize);
    const start = offset + 1;
    const end = offset + slice.length;
    chunks.push({
      index: chunks.length,
      start,
      end,
      label: `${start}~${end}`,
      items: slice,
    });
  }

  return chunks;
}

/**
 * Formats collected video entries into clipboard-ready lines (`url`, `title`, or `markdown`).
 */
export function formatVideosForCopy(
  videos: readonly Pick<CollectedVideoItem, "videoId" | "title" | "url">[],
  format: VideoCopyFormat,
): string {
  const lines: string[] = [];

  for (const video of videos) {
    const canonicalUrl =
      buildCanonicalVideoUrl(video.videoId) ||
      normalizeYouTubeVideoUrl(video.url);
    if (!canonicalUrl) {
      continue;
    }
    const cleanTitle = video.title.replace(/\s+/g, " ").trim();

    switch (format) {
      case "url":
        lines.push(canonicalUrl);
        break;
      case "title":
        lines.push(
          cleanTitle ? `${cleanTitle} - ${canonicalUrl}` : canonicalUrl,
        );
        break;
      case "markdown": {
        const label = cleanTitle
          ? cleanTitle.replace(/\[/g, "\\[").replace(/\]/g, "\\]")
          : canonicalUrl;
        lines.push(`- [${label}](${canonicalUrl})`);
        break;
      }
    }
  }

  return lines.join("\n");
}

/**
 * Clamps channel auto-load targets to the `[1, 500]` safety range.
 */
export function clampAutoLoadTarget(target: number): number {
  if (!Number.isFinite(target)) {
    return NOTEBOOKLM_CHUNK_SIZE;
  }
  return Math.max(1, Math.min(MAX_AUTO_LOAD_VIDEOS, Math.floor(target)));
}

/**
 * Checks whether a YouTube pathname corresponds to `/feed/channels`.
 */
export function isChannelsFeedPathname(pathname: string): boolean {
  return (
    pathname === "/feed/channels" || pathname.startsWith("/feed/channels/")
  );
}
