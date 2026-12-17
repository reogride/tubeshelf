import type { ChannelRecord } from "./storage-schema";

const HANGUL_SYLLABLE_START = 0xac00;
const HANGUL_SYLLABLE_END = 0xd7a3;
const CHOSUNG_INTERVAL = 588;

const CHOSUNG_CONSONANTS = [
  "ㄱ",
  "ㄲ",
  "ㄴ",
  "ㄷ",
  "ㄸ",
  "ㄹ",
  "ㅁ",
  "ㅂ",
  "ㅃ",
  "ㅅ",
  "ㅆ",
  "ㅇ",
  "ㅈ",
  "ㅉ",
  "ㅊ",
  "ㅋ",
  "ㅌ",
  "ㅍ",
  "ㅎ",
] as const;

const CHANNEL_SUBPATH_SUFFIX =
  /\/(?:videos|featured|shorts|streams|playlists|community|about)\/?$/i;

/**
 * Extracts the 19 Korean initial consonants (초성) for Hangul syllables (U+AC00..U+D7A3)
 * and lowercases all other characters.
 */
export function getChosung(input: string): string {
  let result = "";
  for (const ch of input) {
    const code = ch.charCodeAt(0);
    if (code >= HANGUL_SYLLABLE_START && code <= HANGUL_SYLLABLE_END) {
      const chosungIndex = Math.floor(
        (code - HANGUL_SYLLABLE_START) / CHOSUNG_INTERVAL,
      );
      result += CHOSUNG_CONSONANTS[chosungIndex] ?? ch;
    } else {
      result += ch.toLowerCase();
    }
  }
  return result;
}

/**
 * Matches a target string against a search query using case-insensitive substring
 * or Korean initial consonant (초성) matching.
 */
export function matchesSearchQuery(target: string, query: string): boolean {
  const normalizedQuery = query.trim().toLowerCase();
  if (normalizedQuery.length === 0) {
    return true;
  }
  if (target.toLowerCase().includes(normalizedQuery)) {
    return true;
  }
  return getChosung(target).includes(normalizedQuery);
}

/**
 * Filters channels whose name or handle matches the given query.
 */
export function filterChannelsByQuery(
  channels: readonly ChannelRecord[],
  query: string,
): ChannelRecord[] {
  const normalizedQuery = query.trim();
  if (normalizedQuery.length === 0) {
    return [...channels];
  }
  return channels.filter(
    (channel) =>
      matchesSearchQuery(channel.name, normalizedQuery) ||
      matchesSearchQuery(channel.handle, normalizedQuery),
  );
}

/**
 * Builds the canonical YouTube `/videos` tab URL for a channel without duplicating `/videos`.
 */
export function buildChannelVideosUrl(
  channel: Pick<ChannelRecord, "id" | "url" | "handle">,
): string {
  const trimmedHandle = channel.handle
    .trim()
    .replace(/^\/+/, "")
    .replace(/\/+$/, "")
    .replace(/\/videos$/i, "");
  if (trimmedHandle.length > 0) {
    const normalizedHandle = trimmedHandle.startsWith("@")
      ? trimmedHandle
      : `@${trimmedHandle}`;
    return `https://www.youtube.com/${normalizedHandle}/videos`;
  }

  const trimmedUrl = channel.url.trim();
  if (trimmedUrl.length > 0) {
    const candidate = trimmedUrl.startsWith("/")
      ? `https://www.youtube.com${trimmedUrl}`
      : trimmedUrl;
    try {
      const parsed = new URL(candidate);
      const cleanPath = parsed.pathname
        .replace(/\/+$/, "")
        .replace(CHANNEL_SUBPATH_SUFFIX, "")
        .replace(/\/+$/, "");
      if (cleanPath.length > 0 && cleanPath !== "/") {
        return `https://www.youtube.com${cleanPath}/videos`;
      }
    } catch {
      // Fallback to canonical channel ID URL below.
    }
  }

  return `https://www.youtube.com/channel/${channel.id}/videos`;
}
