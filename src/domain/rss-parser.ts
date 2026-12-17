export interface RssVideoEntry {
  videoId: string;
  channelId: string;
  title: string;
  url: string;
  publishedAt: string;
  isShort: boolean;
}

const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{6,}$/;
const ENTRY_BLOCK_PATTERN = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
const AUTHOR_BLOCK_PATTERN = /<author\b[^>]*>[\s\S]*?<\/author>/gi;
const SHORTS_PATH_PATTERN = /\/shorts\//i;
const SHORTS_TAG_PATTERN = /(^|\s)#shorts?\b/i;

/**
 * Builds the canonical YouTube Atom RSS feed URL for a `UC...` channel ID.
 */
export function buildChannelRssFeedUrl(channelId: string): string {
  return `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`;
}

function decodeXmlEntities(value: string): string {
  return value.replace(
    /&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos|#39);/g,
    (match, entity: string) => {
      switch (entity) {
        case "amp":
          return "&";
        case "lt":
          return "<";
        case "gt":
          return ">";
        case "quot":
          return '"';
        case "apos":
        case "#39":
          return "'";
        default: {
          if (entity.startsWith("#x") || entity.startsWith("#X")) {
            const code = Number.parseInt(entity.slice(2), 16);
            return Number.isFinite(code) && code > 0 && code <= 0x10ffff
              ? String.fromCodePoint(code)
              : match;
          }
          if (entity.startsWith("#")) {
            const code = Number.parseInt(entity.slice(1), 10);
            return Number.isFinite(code) && code > 0 && code <= 0x10ffff
              ? String.fromCodePoint(code)
              : match;
          }
          return match;
        }
      }
    },
  );
}

function extractTagText(xml: string, tagName: string): string {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(
    `<${escaped}\\b[^>]*>([\\s\\S]*?)<\\/${escaped}>`,
    "i",
  );
  const match = xml.match(pattern);
  if (!match?.[1]) {
    return "";
  }
  const trimmed = match[1].trim();
  const raw = trimmed.replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/i, "$1").trim();
  return decodeXmlEntities(raw);
}

function extractAlternateLinkHref(entryXml: string): string {
  const linkTags = entryXml.match(/<link\b[^>]*\/?>/gi) ?? [];
  let fallbackHref = "";

  for (const tag of linkTags) {
    const hrefMatch = tag.match(/\bhref\s*=\s*["']([^"']+)["']/i);
    if (!hrefMatch?.[1]) {
      continue;
    }
    const href = decodeXmlEntities(hrefMatch[1].trim());
    if (!fallbackHref) {
      fallbackHref = href;
    }
    if (/\brel\s*=\s*["']alternate["']/i.test(tag)) {
      return href;
    }
  }

  return fallbackHref;
}

function extractVideoIdFromHref(href: string): string {
  if (!href) {
    return "";
  }
  const watchMatch = href.match(/[?&]v=([A-Za-z0-9_-]{6,})/);
  if (watchMatch?.[1]) {
    return watchMatch[1];
  }
  const shortsMatch = href.match(/\/shorts\/([A-Za-z0-9_-]{6,})/);
  if (shortsMatch?.[1]) {
    return shortsMatch[1];
  }
  return "";
}

function extractVideoId(entryXml: string, linkHref: string): string {
  const direct = extractTagText(entryXml, "yt:videoId");
  if (VIDEO_ID_PATTERN.test(direct)) {
    return direct;
  }

  const atomId = extractTagText(entryXml, "id");
  const prefixedMatch = atomId.match(/yt:video:([A-Za-z0-9_-]{6,})/);
  if (prefixedMatch?.[1]) {
    return prefixedMatch[1];
  }

  const fromLink = extractVideoIdFromHref(linkHref);
  return VIDEO_ID_PATTERN.test(fromLink) ? fromLink : "";
}

/**
 * Parses YouTube Atom RSS XML (`feeds/videos.xml`) into deduplicated video entries.
 */
export function parseYouTubeRssXml(
  xml: string,
  fallbackChannelId = "",
): RssVideoEntry[] {
  const entries: RssVideoEntry[] = [];
  const seenIds = new Set<string>();
  const normalizedFallbackChannelId = fallbackChannelId.trim();

  ENTRY_BLOCK_PATTERN.lastIndex = 0;
  let match = ENTRY_BLOCK_PATTERN.exec(xml);
  while (match !== null) {
    const entryXml = match[1] ?? "";
    const linkHref = extractAlternateLinkHref(entryXml);
    const videoId = extractVideoId(entryXml, linkHref);
    if (!videoId || seenIds.has(videoId)) {
      match = ENTRY_BLOCK_PATTERN.exec(xml);
      continue;
    }

    const entryWithoutAuthor = entryXml.replace(AUTHOR_BLOCK_PATTERN, "");
    const title =
      extractTagText(entryWithoutAuthor, "title") ||
      extractTagText(entryWithoutAuthor, "media:title");
    const channelId =
      extractTagText(entryWithoutAuthor, "yt:channelId") ||
      normalizedFallbackChannelId;
    const publishedAt = extractTagText(entryWithoutAuthor, "published");
    const isShort =
      SHORTS_PATH_PATTERN.test(linkHref) || SHORTS_TAG_PATTERN.test(title);

    seenIds.add(videoId);
    entries.push({
      videoId,
      channelId,
      title,
      url: `https://www.youtube.com/watch?v=${videoId}`,
      publishedAt,
      isShort,
    });

    match = ENTRY_BLOCK_PATTERN.exec(xml);
  }

  return entries;
}

/**
 * Filters parsed RSS video entries according to collector/launcher options.
 */
export function filterRssEntries(
  entries: readonly RssVideoEntry[],
  options?: { excludeShorts?: boolean },
): RssVideoEntry[] {
  const excludeShorts = options?.excludeShorts ?? false;
  if (!excludeShorts) {
    return [...entries];
  }
  return entries.filter((entry) => !entry.isShort);
}
