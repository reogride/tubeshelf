import { isValidChannelId, type ScannedChannel } from "./storage-schema";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function extractYtText(node: unknown): string {
  if (typeof node === "string") {
    return node.trim();
  }
  if (!isRecord(node)) {
    return "";
  }
  if (typeof node.simpleText === "string") {
    return node.simpleText.trim();
  }
  if (Array.isArray(node.runs)) {
    let combined = "";
    for (const run of node.runs) {
      if (isRecord(run) && typeof run.text === "string") {
        combined += run.text;
      }
    }
    return combined.trim();
  }
  return "";
}

export function extractHandleFromUrl(urlOrPath: string): string {
  const trimmed = urlOrPath.trim();
  if (trimmed.length === 0) {
    return "";
  }
  const match = trimmed.match(
    /(?:^|\/|\s)(@[\p{L}\p{N}_.-]+)(?=\s|[/?#•·,;:]|$)/u,
  );
  return match?.[1] ?? "";
}

export function normalizeChannelAvatarUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return "";
  }
  if (trimmed.startsWith("//")) {
    return `https:${trimmed}`;
  }
  return trimmed;
}

export function normalizeYoutubeChannelUrl(
  rawUrl: string,
  channelId: string,
): string {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return `https://www.youtube.com/channel/${channelId}`;
  }
  if (trimmed.startsWith("https://") || trimmed.startsWith("http://")) {
    return trimmed;
  }
  if (trimmed.startsWith("/")) {
    return `https://www.youtube.com${trimmed}`;
  }
  if (trimmed.startsWith("@")) {
    return `https://www.youtube.com/${trimmed}`;
  }
  return `https://www.youtube.com/channel/${channelId}`;
}

export function extractBestThumbnailUrl(thumbnailNode: unknown): string {
  if (!isRecord(thumbnailNode) || !Array.isArray(thumbnailNode.thumbnails)) {
    return "";
  }
  let bestUrl = "";
  for (const entry of thumbnailNode.thumbnails) {
    if (isRecord(entry) && typeof entry.url === "string" && entry.url.trim()) {
      bestUrl = normalizeChannelAvatarUrl(entry.url);
    }
  }
  return bestUrl;
}

export function extractChannelFromRendererData(
  node: unknown,
): ScannedChannel | null {
  if (!isRecord(node)) {
    return null;
  }

  const navEndpoint = isRecord(node.navigationEndpoint)
    ? node.navigationEndpoint
    : null;
  const browseEndpoint =
    navEndpoint && isRecord(navEndpoint.browseEndpoint)
      ? navEndpoint.browseEndpoint
      : null;
  const webCommandMeta =
    navEndpoint &&
    isRecord(navEndpoint.commandMetadata) &&
    isRecord(navEndpoint.commandMetadata.webCommandMetadata)
      ? navEndpoint.commandMetadata.webCommandMetadata
      : null;

  const subscribeButton = isRecord(node.subscribeButton)
    ? node.subscribeButton
    : null;
  const subscribeRenderer =
    subscribeButton && isRecord(subscribeButton.subscribeButtonRenderer)
      ? subscribeButton.subscribeButtonRenderer
      : null;

  const rawId =
    typeof node.channelId === "string"
      ? node.channelId
      : browseEndpoint && typeof browseEndpoint.browseId === "string"
        ? browseEndpoint.browseId
        : subscribeRenderer && typeof subscribeRenderer.channelId === "string"
          ? subscribeRenderer.channelId
          : "";

  if (!isValidChannelId(rawId)) {
    return null;
  }

  const canonicalBaseUrl =
    browseEndpoint && typeof browseEndpoint.canonicalBaseUrl === "string"
      ? browseEndpoint.canonicalBaseUrl
      : webCommandMeta && typeof webCommandMeta.url === "string"
        ? webCommandMeta.url
        : "";

  const subscriberText = extractYtText(node.subscriberCountText);
  const videoCountText = extractYtText(node.videoCountText);

  let handle = extractHandleFromUrl(canonicalBaseUrl);
  if (!handle && subscriberText.startsWith("@")) {
    handle = extractHandleFromUrl(subscriberText);
  }
  if (!handle && videoCountText.startsWith("@")) {
    handle = extractHandleFromUrl(videoCountText);
  }

  const name = extractYtText(node.title) || handle || rawId;
  const rawUrl = canonicalBaseUrl || (handle ? `/${handle}` : "");
  const url = normalizeYoutubeChannelUrl(rawUrl, rawId);
  const avatarUrl = extractBestThumbnailUrl(node.thumbnail);

  return {
    id: rawId,
    name,
    handle,
    url,
    avatarUrl,
  };
}

export function isChannelsFeedInitialData(payload: unknown): boolean {
  if (!isRecord(payload) && !Array.isArray(payload)) {
    return false;
  }

  const stack: unknown[] = [payload];
  const visited = new Set<object>();

  while (stack.length > 0) {
    const current = stack.pop();
    if (typeof current !== "object" || current === null) {
      continue;
    }
    if (visited.has(current)) {
      continue;
    }
    visited.add(current);

    if (Array.isArray(current)) {
      for (let i = current.length - 1; i >= 0; i -= 1) {
        stack.push(current[i]);
      }
      continue;
    }

    if (!isRecord(current)) {
      continue;
    }

    if (current.browseId === "FEchannels") {
      return true;
    }
    if (current.key === "browse_id" && current.value === "FEchannels") {
      return true;
    }

    const keys = Object.keys(current);
    for (let i = keys.length - 1; i >= 0; i -= 1) {
      const key = keys[i];
      if (key !== undefined) {
        stack.push(current[key]);
      }
    }
  }

  return false;
}

export function extractChannelsFromYtInitialData(
  payload: unknown,
): ScannedChannel[] {
  if (!isRecord(payload) && !Array.isArray(payload)) {
    return [];
  }

  const stack: unknown[] = [payload];
  const visited = new Set<object>();
  const extracted: ScannedChannel[] = [];

  while (stack.length > 0) {
    const current = stack.pop();
    if (typeof current !== "object" || current === null) {
      continue;
    }
    if (visited.has(current)) {
      continue;
    }
    visited.add(current);

    if (Array.isArray(current)) {
      for (let i = current.length - 1; i >= 0; i -= 1) {
        stack.push(current[i]);
      }
      continue;
    }

    if (!isRecord(current)) {
      continue;
    }

    if (isRecord(current.channelRenderer)) {
      const parsed = extractChannelFromRendererData(current.channelRenderer);
      if (parsed) {
        extracted.push(parsed);
      }
    }

    if (isRecord(current.gridChannelRenderer)) {
      const parsed = extractChannelFromRendererData(
        current.gridChannelRenderer,
      );
      if (parsed) {
        extracted.push(parsed);
      }
    }

    const keys = Object.keys(current);
    for (let i = keys.length - 1; i >= 0; i -= 1) {
      const key = keys[i];
      if (key !== undefined) {
        stack.push(current[key]);
      }
    }
  }

  return mergeScannedChannels(extracted);
}

export function mergeScannedChannels(
  ...lists: readonly (readonly ScannedChannel[])[]
): ScannedChannel[] {
  const merged = new Map<string, ScannedChannel>();

  for (const list of lists) {
    for (const item of list) {
      if (!isValidChannelId(item.id)) {
        continue;
      }

      const cleanName = item.name.trim();
      const cleanHandle = item.handle.trim();
      const cleanUrl = normalizeYoutubeChannelUrl(item.url, item.id);
      const cleanAvatar = normalizeChannelAvatarUrl(item.avatarUrl);

      const existing = merged.get(item.id);
      if (!existing) {
        merged.set(item.id, {
          id: item.id,
          name: cleanName || cleanHandle || item.id,
          handle: cleanHandle,
          url: cleanUrl,
          avatarUrl: cleanAvatar,
        });
        continue;
      }

      const preferredName =
        existing.name && existing.name !== existing.id
          ? existing.name
          : cleanName || existing.name;
      const preferredHandle = existing.handle || cleanHandle;
      const preferredUrl =
        existing.url.includes("/@") || !cleanUrl.includes("/@")
          ? existing.url
          : cleanUrl;
      const preferredAvatar = existing.avatarUrl || cleanAvatar;

      merged.set(item.id, {
        id: item.id,
        name: preferredName,
        handle: preferredHandle,
        url: preferredUrl,
        avatarUrl: preferredAvatar,
      });
    }
  }

  return Array.from(merged.values());
}
