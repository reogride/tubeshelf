import {
  isValidChannelId,
  normalizeChannelAvatarUrl,
  normalizeYoutubeChannelUrl,
  type ScannedChannel,
} from "../domain";

export const PAGE_BRIDGE_READY_ATTR = "data-tubeshelf-page-bridge";
export const PAGE_BRIDGE_REQUEST_EVENT = "tubeshelf:page-bridge-request";
export const PAGE_BRIDGE_ACTION_ATTR = "data-tubeshelf-page-bridge-action";
export const PAGE_BRIDGE_RESPONSE_ATTR = "data-tubeshelf-page-bridge-response";

export type PageBridgeAction =
  | "channels_feed_initial_data"
  | "renderer_channel"
  | "watch_channel"
  | "browse_channel"
  | "guide_subscriptions_endpoint";

const PAGE_BRIDGE_ACTIONS = new Set<string>([
  "channels_feed_initial_data",
  "renderer_channel",
  "watch_channel",
  "browse_channel",
  "guide_subscriptions_endpoint",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Type guard validating supported MAIN-world bridge request action names.
 */
export function isPageBridgeAction(value: unknown): value is PageBridgeAction {
  return typeof value === "string" && PAGE_BRIDGE_ACTIONS.has(value);
}

/**
 * Checks whether the Chrome MAIN-world page bridge has registered itself on the document.
 */
export function isPageBridgeReady(doc: Document | null | undefined): boolean {
  return doc?.documentElement?.getAttribute(PAGE_BRIDGE_READY_ATTR) === "1";
}

function parseScannedChannelRecord(raw: unknown): ScannedChannel | null {
  if (!isRecord(raw)) {
    return null;
  }
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  if (!isValidChannelId(id)) {
    return null;
  }
  const rawName = typeof raw.name === "string" ? raw.name.trim() : "";
  const handle = typeof raw.handle === "string" ? raw.handle.trim() : "";
  const rawUrl = typeof raw.url === "string" ? raw.url.trim() : "";
  const rawAvatar =
    typeof raw.avatarUrl === "string" ? raw.avatarUrl.trim() : "";

  const normalizedAvatar = normalizeChannelAvatarUrl(rawAvatar);
  const safeAvatarUrl =
    normalizedAvatar.startsWith("https://") ||
    normalizedAvatar.startsWith("http://")
      ? normalizedAvatar
      : "";

  return {
    id,
    name: rawName || handle || id,
    handle,
    url: normalizeYoutubeChannelUrl(rawUrl || (handle ? `/${handle}` : ""), id),
    avatarUrl: safeAvatarUrl,
  };
}

/**
 * Parses and sanitizes a serialized single-channel payload returned by the MAIN-world bridge.
 */
export function parseBridgeChannelResponse(
  raw: string | null,
): ScannedChannel | null {
  if (!raw) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return parseScannedChannelRecord(parsed);
  } catch {
    return null;
  }
}

/**
 * Parses and sanitizes a serialized channel list payload returned by the MAIN-world bridge.
 */
export function parseBridgeChannelListResponse(
  raw: string | null,
): ScannedChannel[] {
  if (!raw) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    const channels: ScannedChannel[] = [];
    for (const item of parsed) {
      const normalized = parseScannedChannelRecord(item);
      if (normalized) {
        channels.push(normalized);
      }
    }
    return channels;
  } catch {
    return [];
  }
}

/**
 * Parses a boolean bridge flag (`"1"` / `"0"`).
 */
export function parseBridgeBooleanResponse(raw: string | null): boolean {
  return raw === "1";
}

/**
 * Dispatches a synchronous cross-world Custom/DOM Event on a target element and reads its attribute response.
 */
export function requestPageBridge(
  target: Element,
  action: PageBridgeAction,
): string | null {
  if (
    typeof Event === "undefined" ||
    typeof target.setAttribute !== "function" ||
    typeof target.getAttribute !== "function" ||
    typeof target.removeAttribute !== "function" ||
    typeof target.dispatchEvent !== "function"
  ) {
    return null;
  }

  target.removeAttribute(PAGE_BRIDGE_RESPONSE_ATTR);
  target.setAttribute(PAGE_BRIDGE_ACTION_ATTR, action);

  try {
    target.dispatchEvent(
      new Event(PAGE_BRIDGE_REQUEST_EVENT, {
        bubbles: true,
        composed: true,
      }),
    );
    return target.getAttribute(PAGE_BRIDGE_RESPONSE_ATTR);
  } catch {
    return null;
  } finally {
    target.removeAttribute(PAGE_BRIDGE_ACTION_ATTR);
    target.removeAttribute(PAGE_BRIDGE_RESPONSE_ATTR);
  }
}
