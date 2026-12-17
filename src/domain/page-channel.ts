import {
  extractBestThumbnailUrl,
  extractHandleFromUrl,
  extractYtText,
  normalizeChannelAvatarUrl,
  normalizeYoutubeChannelUrl,
} from "./channel-scan";
import {
  type ChannelRecord,
  isValidChannelId,
  type ScannedChannel,
} from "./storage-schema";

export type YouTubePageKind = "watch" | "channel" | "other";

const CHANNEL_ROOT_SEGMENTS = new Set([
  "featured",
  "videos",
  "shorts",
  "streams",
  "podcasts",
  "courses",
  "playlists",
  "community",
  "posts",
  "store",
  "channels",
  "about",
  "search",
  "live",
  "releases",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getNestedRecord(
  root: unknown,
  path: readonly string[],
): Record<string, unknown> | null {
  let current: unknown = root;
  for (const segment of path) {
    if (!isRecord(current)) {
      return null;
    }
    current = current[segment];
  }
  return isRecord(current) ? current : null;
}

function extractChannelIdFromAnyUrl(rawUrl: string): string {
  const match = rawUrl.match(/\/channel\/(UC[A-Za-z0-9_-]+)/);
  const candidate = match?.[1] ?? "";
  return isValidChannelId(candidate) ? candidate : "";
}

function normalizeHandleCandidate(rawHandle: string): string {
  const extracted = extractHandleFromUrl(rawHandle);
  if (extracted) {
    return extracted;
  }
  const trimmed = rawHandle.trim();
  if (trimmed.startsWith("@")) {
    return trimmed;
  }
  return trimmed.length > 0 ? `@${trimmed}` : "";
}

/**
 * Classifies a YouTube URL pathname as watch, channel, or other.
 */
export function classifyYouTubePage(pathname: string): YouTubePageKind {
  const cleanPath = pathname.split(/[?#]/)[0] ?? "";
  const segments = cleanPath.split("/").filter((seg) => seg.length > 0);
  const first = segments[0] ?? "";
  const second = segments[1] ?? "";

  if (first === "watch") {
    return "watch";
  }

  if (first.startsWith("@") && first.length > 1) {
    if (!second || CHANNEL_ROOT_SEGMENTS.has(second.toLowerCase())) {
      return "channel";
    }
    return "other";
  }

  if (
    (first === "channel" || first === "c" || first === "user") &&
    second.length > 0
  ) {
    if (first === "channel" && !isValidChannelId(second)) {
      return "other";
    }
    const third = segments[2] ?? "";
    if (!third || CHANNEL_ROOT_SEGMENTS.has(third.toLowerCase())) {
      return "channel";
    }
    return "other";
  }

  return "other";
}

function findFirstRecordByKey(
  root: unknown,
  targetKey: string,
): Record<string, unknown> | null {
  if (!isRecord(root) && !Array.isArray(root)) {
    return null;
  }

  const stack: unknown[] = [root];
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

    const direct = current[targetKey];
    if (isRecord(direct)) {
      return direct;
    }

    const keys = Object.keys(current);
    for (let i = keys.length - 1; i >= 0; i -= 1) {
      const key = keys[i];
      if (key !== undefined) {
        stack.push(current[key]);
      }
    }
  }

  return null;
}

function buildScannedChannel(fields: {
  id: string;
  name?: string;
  handle?: string;
  url?: string;
  avatarUrl?: string;
}): ScannedChannel | null {
  if (!isValidChannelId(fields.id)) {
    return null;
  }
  const cleanHandle = fields.handle?.trim() ?? "";
  const cleanName = fields.name?.trim() || cleanHandle || fields.id;
  const rawUrl = fields.url?.trim() || (cleanHandle ? `/${cleanHandle}` : "");
  return {
    id: fields.id,
    name: cleanName,
    handle: cleanHandle,
    url: normalizeYoutubeChannelUrl(rawUrl, fields.id),
    avatarUrl: normalizeChannelAvatarUrl(fields.avatarUrl ?? ""),
  };
}

function extractOwnerRendererChannel(
  owner: Record<string, unknown>,
): ScannedChannel | null {
  const navEndpoint = getNestedRecord(owner, ["navigationEndpoint"]);
  const browseEndpoint = getNestedRecord(navEndpoint, ["browseEndpoint"]);
  const webCommand = getNestedRecord(navEndpoint, [
    "commandMetadata",
    "webCommandMetadata",
  ]);
  const subButtonRenderer = getNestedRecord(owner, [
    "subscribeButton",
    "subscribeButtonRenderer",
  ]);

  const browseId =
    browseEndpoint && typeof browseEndpoint.browseId === "string"
      ? browseEndpoint.browseId
      : "";
  const subChannelId =
    subButtonRenderer && typeof subButtonRenderer.channelId === "string"
      ? subButtonRenderer.channelId
      : "";

  const rawId = isValidChannelId(browseId)
    ? browseId
    : isValidChannelId(subChannelId)
      ? subChannelId
      : "";

  if (!isValidChannelId(rawId)) {
    return null;
  }

  const canonicalBaseUrl =
    browseEndpoint && typeof browseEndpoint.canonicalBaseUrl === "string"
      ? browseEndpoint.canonicalBaseUrl
      : webCommand && typeof webCommand.url === "string"
        ? webCommand.url
        : "";

  const handle = extractHandleFromUrl(canonicalBaseUrl);
  const name = extractYtText(owner.title);
  const avatarUrl = extractBestThumbnailUrl(owner.thumbnail);

  return buildScannedChannel({
    id: rawId,
    name,
    handle,
    url: canonicalBaseUrl,
    avatarUrl,
  });
}

/**
 * Extracts channel metadata from YouTube `/watch` Polymer or initial response data.
 */
export function extractChannelFromWatchData(
  data: unknown,
): ScannedChannel | null {
  if (!isRecord(data) && !Array.isArray(data)) {
    return null;
  }

  const directOwner = isRecord(data) ? extractOwnerRendererChannel(data) : null;
  if (directOwner) {
    return directOwner;
  }

  const ownerRenderer = findFirstRecordByKey(data, "videoOwnerRenderer");
  if (ownerRenderer) {
    const fromOwner = extractOwnerRendererChannel(ownerRenderer);
    if (fromOwner) {
      return fromOwner;
    }
  }

  const videoDetails = isRecord(data)
    ? (getNestedRecord(data, ["videoDetails"]) ??
      findFirstRecordByKey(data, "videoDetails"))
    : findFirstRecordByKey(data, "videoDetails");

  if (videoDetails && typeof videoDetails.channelId === "string") {
    const channelId = videoDetails.channelId;
    const author =
      typeof videoDetails.author === "string" ? videoDetails.author : "";
    return buildScannedChannel({
      id: channelId,
      name: author,
      url: `/channel/${channelId}`,
    });
  }

  const subscribeButton = findFirstRecordByKey(data, "subscribeButtonRenderer");
  if (subscribeButton && typeof subscribeButton.channelId === "string") {
    return buildScannedChannel({
      id: subscribeButton.channelId,
      url: `/channel/${subscribeButton.channelId}`,
    });
  }

  return null;
}

function extractAvatarFromImageSources(viewModel: unknown): string {
  const sources = getNestedRecord(viewModel, [
    "decoratedAvatarViewModel",
    "avatar",
    "avatarViewModel",
    "image",
  ])?.sources;
  if (!Array.isArray(sources)) {
    return "";
  }
  let best = "";
  for (const source of sources) {
    if (
      isRecord(source) &&
      typeof source.url === "string" &&
      source.url.trim()
    ) {
      best = normalizeChannelAvatarUrl(source.url);
    }
  }
  return best;
}

function extractHandleFromPageHeaderViewModel(
  viewModel: Record<string, unknown>,
): string {
  const rows = getNestedRecord(viewModel, [
    "metadata",
    "contentMetadataViewModel",
  ])?.metadataRows;
  if (!Array.isArray(rows)) {
    return "";
  }
  for (const row of rows) {
    if (!isRecord(row) || !Array.isArray(row.metadataParts)) {
      continue;
    }
    for (const part of row.metadataParts) {
      const content = isRecord(part)
        ? getNestedRecord(part, ["text"])?.content
        : undefined;
      if (typeof content === "string") {
        const handle = extractHandleFromUrl(content);
        if (handle) {
          return handle;
        }
      }
    }
  }
  return "";
}

/**
 * Extracts channel metadata from YouTube channel browse Polymer or initial response data.
 */
export function extractChannelFromBrowseData(
  data: unknown,
): ScannedChannel | null {
  if (!isRecord(data) && !Array.isArray(data)) {
    return null;
  }

  const channelMeta =
    (isRecord(data)
      ? getNestedRecord(data, ["metadata", "channelMetadataRenderer"])
      : null) ?? findFirstRecordByKey(data, "channelMetadataRenderer");

  const c4Header =
    (isRecord(data)
      ? getNestedRecord(data, ["header", "c4TabbedHeaderRenderer"])
      : null) ?? findFirstRecordByKey(data, "c4TabbedHeaderRenderer");

  const pageHeader =
    (isRecord(data)
      ? getNestedRecord(data, [
          "header",
          "pageHeaderRenderer",
          "content",
          "pageHeaderViewModel",
        ])
      : null) ?? findFirstRecordByKey(data, "pageHeaderViewModel");

  const microformat =
    (isRecord(data)
      ? getNestedRecord(data, ["microformat", "microformatDataRenderer"])
      : null) ?? findFirstRecordByKey(data, "microformatDataRenderer");

  const subscribeRenderer = findFirstRecordByKey(
    data,
    "subscribeButtonRenderer",
  );

  const metaId =
    channelMeta && typeof channelMeta.externalId === "string"
      ? channelMeta.externalId
      : "";
  const c4Id =
    c4Header && typeof c4Header.channelId === "string"
      ? c4Header.channelId
      : "";
  const microId =
    microformat && typeof microformat.urlCanonical === "string"
      ? extractChannelIdFromAnyUrl(microformat.urlCanonical)
      : "";
  const subId =
    subscribeRenderer && typeof subscribeRenderer.channelId === "string"
      ? subscribeRenderer.channelId
      : "";

  const channelId = [metaId, c4Id, microId, subId].find((candidate) =>
    isValidChannelId(candidate),
  );
  if (!channelId) {
    return null;
  }

  const vanityUrl =
    channelMeta && typeof channelMeta.vanityChannelUrl === "string"
      ? channelMeta.vanityChannelUrl
      : channelMeta && typeof channelMeta.channelUrl === "string"
        ? channelMeta.channelUrl
        : "";
  const c4Handle = c4Header
    ? extractHandleFromUrl(extractYtText(c4Header.channelHandleText))
    : "";
  const pageHeaderHandle = pageHeader
    ? extractHandleFromPageHeaderViewModel(pageHeader)
    : "";

  const handle =
    extractHandleFromUrl(vanityUrl) || c4Handle || pageHeaderHandle;

  const pageHeaderTitle = getNestedRecord(pageHeader, [
    "title",
    "dynamicTextViewModel",
    "text",
  ])?.content;
  const name =
    (channelMeta && typeof channelMeta.title === "string"
      ? channelMeta.title
      : "") ||
    (c4Header && typeof c4Header.title === "string" ? c4Header.title : "") ||
    (typeof pageHeaderTitle === "string" ? pageHeaderTitle : "") ||
    (microformat && typeof microformat.title === "string"
      ? microformat.title
      : "");

  const avatarUrl =
    (channelMeta ? extractBestThumbnailUrl(channelMeta.avatar) : "") ||
    (c4Header ? extractBestThumbnailUrl(c4Header.avatar) : "") ||
    (pageHeader ? extractAvatarFromImageSources(pageHeader.image) : "") ||
    (microformat ? extractBestThumbnailUrl(microformat.thumbnail) : "");

  const preferredUrl = vanityUrl || (handle ? `/${handle}` : "");

  return buildScannedChannel({
    id: channelId,
    name,
    handle,
    url: preferredUrl,
    avatarUrl,
  });
}

/**
 * Finds an existing channel record by ID, handle, or unique exact name match.
 */
export function findChannelByIdOrHandle(
  channels: readonly ChannelRecord[],
  criteria: { channelId?: string; handle?: string; name?: string },
): ChannelRecord | null {
  const candidateId = criteria.channelId?.trim() ?? "";
  if (candidateId && isValidChannelId(candidateId)) {
    const byId = channels.find((ch) => ch.id === candidateId);
    if (byId) {
      return byId;
    }
  }

  const candidateHandle = criteria.handle
    ? normalizeHandleCandidate(criteria.handle).toLowerCase()
    : "";
  if (candidateHandle) {
    const byHandle = channels.find(
      (ch) => ch.handle.trim().toLowerCase() === candidateHandle,
    );
    if (byHandle) {
      return byHandle;
    }
  }

  const candidateName = criteria.name?.trim().toLowerCase() ?? "";
  if (candidateName) {
    const byName = channels.filter(
      (ch) => ch.name.trim().toLowerCase() === candidateName,
    );
    if (byName.length === 1) {
      return byName[0] ?? null;
    }
  }

  return null;
}
