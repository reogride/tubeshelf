import {
  extractHandleFromUrl,
  isChannelsFeedPathname,
  isValidChannelId,
  mergeScannedChannels,
  normalizeChannelAvatarUrl,
  normalizeYoutubeChannelUrl,
  type ScannedChannel,
} from "../domain";
import {
  createLogger,
  type Logger,
  type RuntimeTransport,
  requestRuntime,
  type SyncTriggerResult,
  sendRuntimeMessage,
  t,
} from "../shared";
import { createToastController, type ToastController } from "../ui";
import {
  defaultYouTubePageReader,
  extractChannelIdFromHref,
  type YouTubePageReader,
} from "./youtube-dom";

const defaultLogger = createLogger("sync");

const DEFAULT_SETTLE_INTERVAL_MS = 900;
const DEFAULT_MAX_IDLE_ROUNDS = 3;
const DEFAULT_MAX_SCROLL_ROUNDS = 200;

export interface SubscriptionSyncOptions {
  doc?: Document;
  win?: Window;
  toast?: ToastController;
  transport?: RuntimeTransport;
  pageReader?: YouTubePageReader;
  logger?: Logger;
  settleIntervalMs?: number;
  maxIdleRounds?: number;
  maxScrollRounds?: number;
  now?: () => Date;
}

export function isChannelsFeedPage(
  pathname: string = window.location.pathname,
): boolean {
  return isChannelsFeedPathname(pathname);
}

function extractChannelsFromDom(
  doc: Document,
  pageReader: YouTubePageReader,
  ytDataChannels: readonly ScannedChannel[],
): ScannedChannel[] {
  const byHandle = new Map<string, ScannedChannel>();
  const byName = new Map<string, ScannedChannel>();

  for (const ch of ytDataChannels) {
    if (ch.handle) {
      byHandle.set(ch.handle.toLowerCase(), ch);
    }
    if (ch.name) {
      byName.set(ch.name.toLowerCase(), ch);
    }
  }

  const renderers = doc.querySelectorAll(
    "ytd-channel-renderer, ytd-grid-channel-renderer",
  );
  const extracted: ScannedChannel[] = [];

  for (const renderer of renderers) {
    const polymerChannel = pageReader.readChannelFromRenderer(renderer);

    const mainLink = renderer.querySelector<HTMLAnchorElement>(
      "a#main-link, a.channel-link, a[href*='/channel/'], a[href*='/@']",
    );
    const channelLink = renderer.querySelector<HTMLAnchorElement>(
      "a[href*='/channel/UC']",
    );

    const primaryHref =
      mainLink?.getAttribute("href") ?? channelLink?.getAttribute("href") ?? "";
    const secondaryHref = channelLink?.getAttribute("href") ?? "";

    const titleEl = renderer.querySelector(
      "#channel-title #text, #text.ytd-channel-name, yt-formatted-string#text",
    );
    const domName =
      titleEl?.textContent?.trim() || mainLink?.textContent?.trim() || "";

    const handleEl = renderer.querySelector("#subscribers, #channel-handle");
    const handleText = handleEl?.textContent?.trim() ?? "";

    const domHandle =
      extractHandleFromUrl(primaryHref) ||
      (handleText.startsWith("@") ? extractHandleFromUrl(handleText) : "");

    const resolvedHandle = polymerChannel?.handle || domHandle;
    const resolvedName = polymerChannel?.name || domName;

    let channelId =
      polymerChannel?.id ||
      extractChannelIdFromHref(primaryHref) ||
      extractChannelIdFromHref(secondaryHref);

    if (!channelId && resolvedHandle) {
      channelId = byHandle.get(resolvedHandle.toLowerCase())?.id ?? "";
    }
    if (!channelId && resolvedName) {
      channelId = byName.get(resolvedName.toLowerCase())?.id ?? "";
    }

    if (!isValidChannelId(channelId)) {
      continue;
    }

    const imgEl = renderer.querySelector<HTMLImageElement>(
      "img#img, yt-img-shadow img",
    );
    const domAvatar = normalizeChannelAvatarUrl(
      imgEl?.currentSrc || imgEl?.getAttribute("src") || "",
    );

    const url = normalizeYoutubeChannelUrl(
      polymerChannel?.url ||
        primaryHref ||
        (resolvedHandle ? `/${resolvedHandle}` : ""),
      channelId,
    );

    extracted.push({
      id: channelId,
      name: resolvedName || resolvedHandle || channelId,
      handle: resolvedHandle,
      url,
      avatarUrl: polymerChannel?.avatarUrl || domAvatar,
    });
  }

  return extracted;
}

function scanCurrentPageChannels(
  doc: Document,
  win: Window,
  pageReader: YouTubePageReader,
): ScannedChannel[] {
  const fromYtData = pageReader.readChannelsFeedInitialData(doc, win);
  const fromDom = extractChannelsFromDom(doc, pageReader, fromYtData);
  return mergeScannedChannels(fromDom, fromYtData);
}

function scrollPageToBottom(doc: Document, win: Window): number {
  const scrollTarget = doc.scrollingElement ?? doc.documentElement ?? doc.body;
  const height = scrollTarget ? scrollTarget.scrollHeight : 0;
  if (typeof win.scrollTo === "function") {
    win.scrollTo({ top: height, behavior: "auto" });
  }
  if (scrollTarget) {
    scrollTarget.scrollTop = height;
  }
  return height;
}

function waitWithAbort(
  win: Window,
  ms: number,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const timer = win.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);

    function onAbort(): void {
      win.clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      resolve();
    }

    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Runs the `/feed/channels` auto-scroll scan, merges channel metadata, and reconciles state with the background coordinator.
 */
export async function runSubscriptionSync(
  options?: SubscriptionSyncOptions,
): Promise<SyncTriggerResult> {
  const doc = options?.doc ?? document;
  const win = options?.win ?? window;
  const pageReader = options?.pageReader ?? defaultYouTubePageReader;
  const transport = options?.transport ?? sendRuntimeMessage;
  const logger = options?.logger ?? defaultLogger;
  const settleIntervalMs =
    options?.settleIntervalMs ?? DEFAULT_SETTLE_INTERVAL_MS;
  const maxIdleRounds = options?.maxIdleRounds ?? DEFAULT_MAX_IDLE_ROUNDS;
  const maxScrollRounds = options?.maxScrollRounds ?? DEFAULT_MAX_SCROLL_ROUNDS;
  const getNow = options?.now ?? (() => new Date());

  if (!isChannelsFeedPage(win.location.pathname)) {
    return { status: "skipped", reason: "not_channels_page" };
  }

  const toast = options?.toast ?? createToastController();
  const abortController = new AbortController();

  await logger.info("Subscription sync started", {
    url: win.location.href,
  });

  let scanned = scanCurrentPageChannels(doc, win, pageReader);
  toast.showProgress(t("syncProgress", scanned.length), () => {
    abortController.abort();
  });

  let idleRounds = 0;
  let round = 0;

  while (
    !abortController.signal.aborted &&
    idleRounds < maxIdleRounds &&
    round < maxScrollRounds
  ) {
    round += 1;
    const prevHeight = scrollPageToBottom(doc, win);
    const prevCount = scanned.length;

    await waitWithAbort(win, settleIntervalMs, abortController.signal);
    if (abortController.signal.aborted) {
      break;
    }

    scanned = scanCurrentPageChannels(doc, win, pageReader);
    toast.updateProgress(t("syncProgress", scanned.length));

    const scrollTarget =
      doc.scrollingElement ?? doc.documentElement ?? doc.body;
    const nextHeight = scrollTarget ? scrollTarget.scrollHeight : 0;

    if (nextHeight > prevHeight || scanned.length > prevCount) {
      idleRounds = 0;
    } else {
      idleRounds += 1;
    }
  }

  if (abortController.signal.aborted) {
    await logger.warn("Subscription sync aborted by user", {
      scannedCount: scanned.length,
    });
    toast.complete(t("syncAborted"));
    return { status: "skipped", reason: "aborted" };
  }

  scanned = scanCurrentPageChannels(doc, win, pageReader);
  if (scanned.length === 0) {
    await logger.warn("Subscription sync read 0 channels; state preserved");
    toast.complete(t("syncEmpty"));
    return { status: "skipped", reason: "empty_scan" };
  }

  const result = await requestRuntime(
    {
      type: "TUBESHELF_RECONCILE_SYNC",
      scanned,
      nowIso: getNow().toISOString(),
    },
    "errUnexpectedSyncResponse",
    transport,
  );

  if (!result.ok) {
    await logger.error("Subscription sync reconcile failed", {
      error: result.error,
    });
    toast.complete(t("syncSaveFailed", result.error));
    throw new Error(result.error);
  }

  const reconciled = result.data;
  if (reconciled.skippedReason === "empty_scan") {
    await logger.warn("Subscription sync produced empty valid channel set");
    toast.complete(t("syncEmpty"));
    return { status: "skipped", reason: "empty_scan" };
  }

  await logger.info("Subscription sync completed", {
    total: reconciled.total,
    added: reconciled.added,
    removed: reconciled.removed,
    updated: reconciled.updated,
  });

  toast.complete(
    t("syncCompleted", [
      reconciled.total,
      reconciled.added,
      reconciled.removed,
    ]),
  );

  return {
    status: "completed",
    added: reconciled.added,
    removed: reconciled.removed,
    updated: reconciled.updated,
    total: reconciled.total,
  };
}
