import {
  type CollectedVideoItem,
  type CollectorPageKind,
  formatVideosForCopy,
  type VideoCopyFormat,
} from "../domain";
import { t } from "./i18n";
import {
  type ManagerInitialView,
  type RuntimeRequestResult,
  type RuntimeTransport,
  requestRuntime,
  type SyncTriggerResult,
} from "./messaging";

export interface SyncTriggerNotice {
  message: string;
  tone: "default" | "error";
  completed: boolean;
}

/**
 * Formats a `TUBESHELF_TRIGGER_SYNC` result uniformly across Popup and Manager views.
 */
export function formatSyncTriggerNotice(
  result: SyncTriggerResult,
): SyncTriggerNotice {
  switch (result.status) {
    case "completed":
      return {
        message: t("syncCompleted", [
          result.total,
          result.added,
          result.removed,
        ]),
        tone: "default",
        completed: true,
      };
    case "opened_channels_page":
      return {
        message: t("syncStartedInTab"),
        tone: "default",
        completed: false,
      };
    case "skipped":
      switch (result.reason) {
        case "aborted":
          return {
            message: t("syncAborted"),
            tone: "default",
            completed: false,
          };
        case "empty_scan":
          return {
            message: t("syncEmpty"),
            tone: "error",
            completed: false,
          };
        case "already_running":
          return {
            message: t("syncAlreadyRunning"),
            tone: "default",
            completed: false,
          };
        case "not_channels_page":
          return {
            message: t("syncRetryOnChannelsPage"),
            tone: "default",
            completed: false,
          };
      }
  }
}

export type CopyChannelRssResult =
  | { ok: true; count: number }
  | { ok: false; reason: "fetch_failed"; error: string }
  | { ok: false; reason: "empty" }
  | { ok: false; reason: "clipboard_failed" };

/**
 * Fetches latest RSS videos for a channel, normalizes URLs via `formatVideosForCopy`, and copies to clipboard.
 */
export async function copyChannelLatestRssLinks(options: {
  channelId: string;
  excludeShorts?: boolean;
  transport?: RuntimeTransport;
  copyText: (text: string) => Promise<boolean>;
}): Promise<CopyChannelRssResult> {
  const result = await requestRuntime(
    {
      type: "TUBESHELF_FETCH_CHANNEL_RSS",
      channelId: options.channelId,
      ...(options.excludeShorts !== undefined
        ? { excludeShorts: options.excludeShorts }
        : {}),
    },
    "errFetchRss",
    options.transport,
  );
  if (!result.ok) {
    return { ok: false, reason: "fetch_failed", error: result.error };
  }

  if (result.data.videos.length === 0) {
    return { ok: false, reason: "empty" };
  }

  const payload =
    formatVideosForCopy(result.data.videos, "url") ||
    result.data.videos.map((video) => video.url).join("\n");
  const copied = await options.copyText(payload);
  if (!copied) {
    return { ok: false, reason: "clipboard_failed" };
  }
  return { ok: true, count: result.data.videos.length };
}

/**
 * Opens or focuses the single Manager dashboard tab through the background coordinator.
 */
export function openManagerDashboard(
  view?: ManagerInitialView,
  transport?: RuntimeTransport,
): Promise<RuntimeRequestResult<"TUBESHELF_OPEN_MANAGER">> {
  return requestRuntime(
    {
      type: "TUBESHELF_OPEN_MANAGER",
      ...(view ? { view } : {}),
    },
    "errBackgroundGeneric",
    transport,
  );
}

/**
 * Returns the localized display label for a video copy format.
 */
export function getVideoCopyFormatLabel(format: VideoCopyFormat): string {
  switch (format) {
    case "url":
      return t("collectorFormatUrl");
    case "title":
      return t("collectorFormatTitle");
    case "markdown":
      return t("collectorFormatMarkdown");
  }
}

/**
 * Returns the localized display label for a YouTube collector page kind.
 */
export function getCollectorPageLabel(pageKind: CollectorPageKind): string {
  switch (pageKind) {
    case "results":
      return t("collectorPageResults");
    case "channel_videos":
      return t("collectorPageChannelVideos");
    case "playlist":
      return t("collectorPagePlaylist");
    case "unsupported":
      return t("collectorPageUnsupported");
  }
}

export type CopyFormattedVideosResult =
  | { ok: true; count: number }
  | { ok: false; reason: "empty" | "clipboard_failed" };

/**
 * Formats a list of collected videos and writes them to the clipboard.
 */
export async function copyFormattedVideos(options: {
  videos: readonly Pick<CollectedVideoItem, "videoId" | "title" | "url">[];
  format: VideoCopyFormat;
  copyText: (text: string) => Promise<boolean>;
}): Promise<CopyFormattedVideosResult> {
  if (options.videos.length === 0) {
    return { ok: false, reason: "empty" };
  }
  const payload = formatVideosForCopy(options.videos, options.format);
  if (!payload) {
    return { ok: false, reason: "empty" };
  }
  const copied = await options.copyText(payload);
  if (!copied) {
    return { ok: false, reason: "clipboard_failed" };
  }
  return { ok: true, count: options.videos.length };
}
