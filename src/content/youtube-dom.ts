import {
  extractChannelFromBrowseData,
  extractChannelFromRendererData,
  extractChannelFromWatchData,
  extractChannelsFromYtInitialData,
  isChannelsFeedInitialData,
  isValidChannelId,
  mergeScannedChannels,
  type ScannedChannel,
} from "../domain";
import {
  isPageBridgeReady,
  parseBridgeBooleanResponse,
  parseBridgeChannelListResponse,
  parseBridgeChannelResponse,
  requestPageBridge,
} from "./page-bridge-protocol";

const MAX_GUIDE_TRAVERSE_DEPTH = 6;
const MAX_GUIDE_VISITED_NODES = 300;

export interface YouTubePageReader {
  readChannelsFeedInitialData(doc: Document, win: Window): ScannedChannel[];
  readChannelFromRenderer(renderer: Element): ScannedChannel | null;
  readWatchChannelData(doc: Document): ScannedChannel | null;
  readBrowseChannelData(doc: Document): ScannedChannel | null;
  hasSubscriptionsGuideEndpoint(section: Element): boolean;
}

export interface YouTubePageReaderOptions {
  allowPageBridge?: boolean;
}

/**
 * Reads the underlying page-context object on Firefox Xray-wrapped DOM nodes when present.
 */
function readWrappedObject(target: object): unknown {
  try {
    const unwrapped = Reflect.get(target, "wrappedJSObject");
    return unwrapped !== undefined ? unwrapped : target;
  } catch {
    return target;
  }
}

/**
 * Safely reads a property from an arbitrary page-context object via `Reflect.get`.
 */
export function readProp(target: unknown, key: string): unknown {
  if (typeof target !== "object" || target === null) {
    return undefined;
  }
  try {
    return Reflect.get(target, key);
  } catch {
    return undefined;
  }
}

/**
 * Collects candidate Polymer payload objects attached to a YouTube custom element.
 */
function getPolymerDataCandidates(element: Element): unknown[] {
  const unwrapped = readWrappedObject(element);
  const polymerData = readProp(unwrapped, "__data");
  const innerData = readProp(polymerData, "data");
  const innerResponse = readProp(innerData, "response");

  return [
    innerResponse,
    innerData,
    readProp(unwrapped, "data"),
    polymerData,
    readProp(unwrapped, "hostData"),
  ].filter((candidate) => candidate !== undefined && candidate !== null);
}

/**
 * Extracts a validated `UC...` channel ID from a YouTube `/channel/UC...` href.
 */
export function extractChannelIdFromHref(href: string): string {
  const match = href.match(/\/channel\/(UC[A-Za-z0-9_-]+)/);
  const candidate = match?.[1] ?? "";
  return isValidChannelId(candidate) ? candidate : "";
}

/**
 * Checks whether a YouTube container is currently active/visible (ignoring hidden cached SPA views).
 */
export function isElementActiveAndVisible(element: Element | null): boolean {
  if (!element) {
    return false;
  }
  if (element.hasAttribute("hidden")) {
    return false;
  }
  const style = readProp(element, "style");
  if (
    readProp(style, "display") === "none" ||
    readProp(style, "visibility") === "hidden"
  ) {
    return false;
  }
  return true;
}

/**
 * Returns the first active and visible element from a collection.
 */
export function firstVisible(elements: Iterable<Element>): Element | null {
  for (const el of elements) {
    if (isElementActiveAndVisible(el)) {
      return el;
    }
  }
  return null;
}

function extractBalancedJsonObject(
  source: string,
  startBraceIndex: number,
): string | null {
  if (source[startBraceIndex] !== "{") {
    return null;
  }

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = startBraceIndex; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === undefined) {
      break;
    }

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        return source.slice(startBraceIndex, i + 1);
      }
    }
  }

  return null;
}

function hasGuideEndpointInPayload(root: unknown): boolean {
  if (typeof root !== "object" || root === null) {
    return false;
  }

  const visited = new WeakSet<object>();
  const queue: Array<{ value: object; depth: number }> = [
    { value: root, depth: 0 },
  ];
  let visitedCount = 0;

  while (queue.length > 0 && visitedCount < MAX_GUIDE_VISITED_NODES) {
    const current = queue.shift();
    if (!current) {
      break;
    }
    const { value, depth } = current;
    if (visited.has(value)) {
      continue;
    }
    visited.add(value);
    visitedCount += 1;

    const browseId = readProp(value, "browseId");
    if (browseId === "FEsubscriptions" || browseId === "FEchannels") {
      return true;
    }

    if (depth >= MAX_GUIDE_TRAVERSE_DEPTH) {
      continue;
    }

    if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item === "object" && item !== null && !visited.has(item)) {
          queue.push({ value: item, depth: depth + 1 });
        }
      }
      continue;
    }

    let keys: string[] = [];
    try {
      keys = Object.keys(value);
    } catch {
      continue;
    }
    for (const key of keys) {
      const child = readProp(value, key);
      if (typeof child === "object" && child !== null && !visited.has(child)) {
        queue.push({ value: child, depth: depth + 1 });
      }
    }
  }

  return false;
}

/**
 * Creates a direct synchronous semantic reader over YouTube page-world Polymer payloads and DOM metadata.
 */
export function createDirectYouTubePageReader(): YouTubePageReader {
  return {
    readChannelsFeedInitialData(doc: Document, win: Window): ScannedChannel[] {
      const candidates: unknown[] = [];

      const ytdApp = doc.querySelector("ytd-app");
      if (ytdApp) {
        const unwrappedApp = readWrappedObject(ytdApp);
        const appData = readProp(unwrappedApp, "data");
        const appPolymerData = readProp(unwrappedApp, "__data");
        const appPolymerInner = readProp(appPolymerData, "data");
        const appPolymerResponse = readProp(appPolymerInner, "response");
        candidates.push(appPolymerResponse, appPolymerInner, appData);
      }

      const unwrappedWindow = readWrappedObject(win);
      candidates.push(readProp(unwrappedWindow, "ytInitialData"));

      const extractedLists: ScannedChannel[][] = [];
      for (const candidate of candidates) {
        if (candidate !== undefined && isChannelsFeedInitialData(candidate)) {
          const channels = extractChannelsFromYtInitialData(candidate);
          if (channels.length > 0) {
            extractedLists.push(channels);
          }
        }
      }

      // Only read inline <script> ytInitialData if it verifies as FEchannels
      // (avoids stale initial-load script payloads from prior SPA routes).
      const scripts = doc.querySelectorAll("script");
      const markerRegex =
        /(?:var\s+ytInitialData|window\s*\[\s*["']ytInitialData["']\s*\]|ytInitialData)\s*=\s*\{/;

      for (const script of scripts) {
        const text = script.textContent;
        if (!text?.includes("ytInitialData")) {
          continue;
        }

        const match = markerRegex.exec(text);
        if (!match) {
          continue;
        }

        const braceIndex = match.index + match[0].length - 1;
        const jsonSlice = extractBalancedJsonObject(text, braceIndex);
        if (!jsonSlice) {
          continue;
        }

        try {
          const parsed: unknown = JSON.parse(jsonSlice);
          if (!isChannelsFeedInitialData(parsed)) {
            continue;
          }
          const channels = extractChannelsFromYtInitialData(parsed);
          if (channels.length > 0) {
            extractedLists.push(channels);
          }
        } catch {
          // Ignore unparseable inline script blocks
        }
      }

      return mergeScannedChannels(...extractedLists);
    },

    readChannelFromRenderer(renderer: Element): ScannedChannel | null {
      const unwrapped = readWrappedObject(renderer);
      const candidates = [
        readProp(unwrapped, "data"),
        readProp(readProp(unwrapped, "__data"), "data"),
        readProp(unwrapped, "__data"),
      ];

      for (const candidate of candidates) {
        const extracted = extractChannelFromRendererData(candidate);
        if (extracted) {
          return extracted;
        }
      }

      return null;
    },

    readWatchChannelData(doc: Document): ScannedChannel | null {
      const flexy =
        firstVisible(doc.querySelectorAll("ytd-watch-flexy")) ??
        doc.querySelector("ytd-watch-flexy");
      const ownerEl =
        firstVisible(
          doc.querySelectorAll(
            "ytd-watch-flexy #owner ytd-video-owner-renderer, ytd-watch-metadata ytd-video-owner-renderer, ytd-video-owner-renderer",
          ),
        ) ?? doc.querySelector("ytd-video-owner-renderer");

      const polymerSources = [ownerEl, flexy].filter(
        (el): el is Element => el !== null,
      );
      for (const el of polymerSources) {
        for (const candidate of getPolymerDataCandidates(el)) {
          const extracted = extractChannelFromWatchData(candidate);
          if (extracted) {
            return extracted;
          }
        }
      }
      return null;
    },

    readBrowseChannelData(doc: Document): ScannedChannel | null {
      const browseEl =
        firstVisible(
          doc.querySelectorAll(
            'ytd-browse[page-subtype="channels"], ytd-browse',
          ),
        ) ?? doc.querySelector('ytd-browse[page-subtype="channels"]');
      const headerEl =
        firstVisible(
          doc.querySelectorAll(
            "ytd-c4-tabbed-header-renderer, yt-page-header-renderer",
          ),
        ) ??
        browseEl?.querySelector(
          "ytd-c4-tabbed-header-renderer, yt-page-header-renderer",
        ) ??
        null;

      const polymerSources = [headerEl, browseEl].filter(
        (el): el is Element => el !== null,
      );
      for (const el of polymerSources) {
        for (const candidate of getPolymerDataCandidates(el)) {
          const extracted = extractChannelFromBrowseData(candidate);
          if (extracted) {
            return extracted;
          }
        }
      }
      return null;
    },

    hasSubscriptionsGuideEndpoint(section: Element): boolean {
      for (const candidate of getPolymerDataCandidates(section)) {
        if (hasGuideEndpointInPayload(candidate)) {
          return true;
        }
      }
      return false;
    },
  };
}

/**
 * Creates a YouTube page semantic reader with an optional Chrome `MAIN`-world bridge fallback.
 */
export function createYouTubePageReader(
  options?: YouTubePageReaderOptions,
): YouTubePageReader {
  const direct = createDirectYouTubePageReader();
  if (options?.allowPageBridge === false) {
    return direct;
  }

  return {
    readChannelsFeedInitialData(doc: Document, win: Window): ScannedChannel[] {
      const directChannels = direct.readChannelsFeedInitialData(doc, win);
      if (!isPageBridgeReady(doc) || !doc.documentElement) {
        return directChannels;
      }
      const bridgedChannels = parseBridgeChannelListResponse(
        requestPageBridge(doc.documentElement, "channels_feed_initial_data"),
      );
      return mergeScannedChannels(directChannels, bridgedChannels);
    },

    readChannelFromRenderer(renderer: Element): ScannedChannel | null {
      const directChannel = direct.readChannelFromRenderer(renderer);
      if (directChannel) {
        return directChannel;
      }
      if (!isPageBridgeReady(renderer.ownerDocument)) {
        return null;
      }
      return parseBridgeChannelResponse(
        requestPageBridge(renderer, "renderer_channel"),
      );
    },

    readWatchChannelData(doc: Document): ScannedChannel | null {
      const directChannel = direct.readWatchChannelData(doc);
      if (directChannel) {
        return directChannel;
      }
      if (!isPageBridgeReady(doc) || !doc.documentElement) {
        return null;
      }
      return parseBridgeChannelResponse(
        requestPageBridge(doc.documentElement, "watch_channel"),
      );
    },

    readBrowseChannelData(doc: Document): ScannedChannel | null {
      const directChannel = direct.readBrowseChannelData(doc);
      if (directChannel) {
        return directChannel;
      }
      if (!isPageBridgeReady(doc) || !doc.documentElement) {
        return null;
      }
      return parseBridgeChannelResponse(
        requestPageBridge(doc.documentElement, "browse_channel"),
      );
    },

    hasSubscriptionsGuideEndpoint(section: Element): boolean {
      if (direct.hasSubscriptionsGuideEndpoint(section)) {
        return true;
      }
      if (!isPageBridgeReady(section.ownerDocument)) {
        return false;
      }
      return parseBridgeBooleanResponse(
        requestPageBridge(section, "guide_subscriptions_endpoint"),
      );
    },
  };
}

export const defaultYouTubePageReader = createYouTubePageReader();
