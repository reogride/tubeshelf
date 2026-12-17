import {
  AUTO_LOAD_PRESETS,
  type CollectedVideoItem,
  type CollectorPageKind,
  type CollectorPageSnapshot,
  clampAutoLoadTarget,
  classifyCollectorPage,
  deduplicateVideos,
  extractYouTubeVideoId,
  filterCollectedVideos,
  formatVideosForCopy,
  isShortVideoTitle,
  isShortVideoUrl,
  NOTEBOOKLM_CHUNK_SIZE,
  splitVideoChunks,
  takeTopVideos,
  type VideoCopyFormat,
} from "../domain";
import {
  type ContentStateStore,
  copyTextToClipboard,
  createLogger,
  getCollectorPageLabel,
  getVideoCopyFormatLabel,
  t,
} from "../shared";
import {
  createCheckSquareIcon,
  createCloseIcon,
  createCopyIcon,
  createLinkIcon,
  detectYouTubeTheme,
  type ToastController,
  type TubeShelfTheme,
} from "../ui";
import {
  createYouTubeLifecycleHub,
  type YouTubeLifecycleHub,
} from "./page-lifecycle";
import {
  firstVisible,
  isElementActiveAndVisible,
  readProp,
} from "./youtube-dom";

export const COLLECTOR_BAR_ID = "tubeshelf-collector-bar";
export const COLLECTOR_POPOVER_ID = "tubeshelf-collector-popover";
const CARD_SELECT_WRAP_CLASS = "ts-card-select-wrap";
const CARD_SELECT_ATTR = "data-tubeshelf-video-id";

const logger = createLogger("collector");

export interface CollectorControllerOptions {
  stateStore: ContentStateStore;
  doc?: Document;
  win?: Window;
  detectTheme?: () => TubeShelfTheme;
  toast?: ToastController;
  copyText?: (text: string, doc?: Document) => Promise<boolean>;
  settleIntervalMs?: number;
  maxIdleRounds?: number;
  mutationDebounceMs?: number;
  lifecycleHub?: YouTubeLifecycleHub;
}

export interface CollectorController {
  start(): void;
  refresh(): void;
  collectSnapshot(): CollectorPageSnapshot;
  dispose(): void;
}

const AD_TAG_NAMES = new Set([
  "YTD-AD-SLOT-RENDERER",
  "YTD-PROMOTED-VIDEO-RENDERER",
  "YTD-PROMOTED-SPARKLES-WEB-RENDERER",
  "YTD-IN-FEED-AD-LAYOUT-RENDERER",
]);

const SHORT_TAG_NAMES = new Set([
  "YTD-REEL-ITEM-RENDERER",
  "YTM-SHORTS-LOCKUP-VIEW-MODEL",
  "YTM-SHORTS-LOCKUP-VIEW-MODEL-V2",
]);

const LIVE_BADGE_TEXTS = new Set(["LIVE", "실시간", "스트리밍 중"]);

function hasAncestorMatching(
  node: Element,
  predicate: (el: Element) => boolean,
): boolean {
  let current: Element | null = node.parentElement;
  while (current) {
    if (predicate(current)) {
      return true;
    }
    current = current.parentElement;
  }
  return false;
}

function resolvePageScope(
  doc: Document,
  pageKind: CollectorPageKind,
): ParentNode {
  switch (pageKind) {
    case "results":
      return firstVisible(doc.querySelectorAll("ytd-search")) ?? doc;
    case "channel_videos":
      return (
        firstVisible(
          doc.querySelectorAll('ytd-browse[page-subtype="channels"]'),
        ) ??
        firstVisible(doc.querySelectorAll("ytd-browse")) ??
        doc
      );
    case "playlist":
      return (
        firstVisible(
          doc.querySelectorAll('ytd-browse[page-subtype="playlist"]'),
        ) ??
        firstVisible(doc.querySelectorAll("ytd-browse")) ??
        doc
      );
    case "unsupported":
      return doc;
  }
}

function resolveMountContainer(
  doc: Document,
  pageKind: CollectorPageKind,
): Element | null {
  const scope = resolvePageScope(doc, pageKind);
  if (pageKind === "unsupported") {
    return null;
  }

  if (pageKind === "results") {
    return (
      firstVisible(
        scope.querySelectorAll(
          "ytd-two-column-search-results-renderer #primary",
        ),
      ) ??
      firstVisible(scope.querySelectorAll("#primary")) ??
      firstVisible(doc.querySelectorAll("ytd-search"))
    );
  }

  if (pageKind === "channel_videos") {
    const richGrid = firstVisible(
      scope.querySelectorAll("ytd-rich-grid-renderer"),
    );
    if (richGrid?.parentElement) {
      return richGrid.parentElement;
    }
    return (
      firstVisible(scope.querySelectorAll("#primary")) ??
      firstVisible(scope.querySelectorAll("#contents"))
    );
  }

  const playlistList = firstVisible(
    scope.querySelectorAll("ytd-playlist-video-list-renderer"),
  );
  if (playlistList?.parentElement) {
    return playlistList.parentElement;
  }
  return (
    firstVisible(scope.querySelectorAll("#primary")) ??
    firstVisible(scope.querySelectorAll("#contents"))
  );
}

function getCardSelectorForPage(pageKind: CollectorPageKind): string {
  switch (pageKind) {
    case "results":
      return [
        "ytd-video-renderer",
        "ytd-reel-item-renderer",
        "ytm-shorts-lockup-view-model",
        "ytm-shorts-lockup-view-model-v2",
        "ytd-ad-slot-renderer",
        "ytd-promoted-video-renderer",
        "ytd-promoted-sparkles-web-renderer",
        "ytd-in-feed-ad-layout-renderer",
      ].join(", ");
    case "channel_videos":
      return "ytd-rich-item-renderer, ytd-grid-video-renderer, ytd-video-renderer";
    case "playlist":
      return "ytd-playlist-video-renderer";
    case "unsupported":
      return "";
  }
}

function pickPrimaryVideoAnchor(
  card: Element,
): { anchor: HTMLAnchorElement; href: string; videoId: string } | null {
  const candidates = card.querySelectorAll<HTMLAnchorElement>(
    'a#video-title, a#video-title-link, a[href*="/watch?v="], a[href*="/shorts/"], a[href*="/live/"], a#thumbnail',
  );
  for (const anchor of candidates) {
    const href = anchor.getAttribute("href") ?? "";
    if (!href) {
      continue;
    }
    const videoId = extractYouTubeVideoId(href);
    if (videoId) {
      return { anchor, href, videoId };
    }
  }
  return null;
}

function extractTitleFromCard(
  card: Element,
  primaryAnchor: HTMLAnchorElement,
): string {
  const titleEl =
    card.querySelector("a#video-title") ??
    card.querySelector("#video-title") ??
    card.querySelector("a#video-title-link") ??
    card.querySelector("h3") ??
    primaryAnchor;

  const attrTitle =
    titleEl.getAttribute("title")?.trim() ||
    titleEl.getAttribute("aria-label")?.trim() ||
    "";
  const textTitle = titleEl.textContent?.replace(/\s+/g, " ").trim() ?? "";
  return attrTitle || textTitle;
}

function isLiveBadgeText(card: Element): boolean {
  const badges = card.querySelectorAll(
    "ytd-badge-supported-renderer, badge-shape, span.ytd-thumbnail-overlay-time-status-renderer",
  );
  for (const badge of badges) {
    const text = badge.textContent?.trim().toUpperCase() ?? "";
    if (LIVE_BADGE_TEXTS.has(text)) {
      return true;
    }
  }
  return false;
}

function extractPageVideos(
  doc: Document,
  pageKind: CollectorPageKind,
): { videos: CollectedVideoItem[]; cardByVideoId: Map<string, Element> } {
  if (pageKind === "unsupported") {
    return { videos: [], cardByVideoId: new Map() };
  }

  const scope = resolvePageScope(doc, pageKind);
  const selector = getCardSelectorForPage(pageKind);
  const cards = scope.querySelectorAll(selector);
  const rawItems: CollectedVideoItem[] = [];
  const cardByVideoId = new Map<string, Element>();

  for (const card of cards) {
    if (!isElementActiveAndVisible(card)) {
      continue;
    }

    const anchorInfo = pickPrimaryVideoAnchor(card);
    if (!anchorInfo) {
      continue;
    }

    const title = extractTitleFromCard(card, anchorInfo.anchor);
    const channelEl = card.querySelector(
      "ytd-channel-name #text, #channel-name #text",
    );
    const channelName =
      channelEl?.textContent?.replace(/\s+/g, " ").trim() ?? "";

    const isShort =
      isShortVideoUrl(anchorInfo.href) ||
      isShortVideoTitle(title) ||
      SHORT_TAG_NAMES.has(card.tagName.toUpperCase()) ||
      card.querySelector('[overlay-style="SHORTS"]') !== null ||
      hasAncestorMatching(
        card,
        (node) =>
          node.tagName.toUpperCase() === "YTD-REEL-SHELF-RENDERER" ||
          (node.tagName.toUpperCase() === "YTD-RICH-SHELF-RENDERER" &&
            node.hasAttribute("is-shorts")),
      );

    const isAd =
      AD_TAG_NAMES.has(card.tagName.toUpperCase()) ||
      hasAncestorMatching(card, (node) =>
        AD_TAG_NAMES.has(node.tagName.toUpperCase()),
      ) ||
      card.querySelector(
        '.badge-style-type-ad, ad-badge-view-model, ytd-promoted-sparkles-web-renderer, [aria-label="광고"], [aria-label="Sponsored"], [aria-label="Ad"]',
      ) !== null;

    const isLive =
      anchorInfo.href.includes("/live/") ||
      card.querySelector(
        '[overlay-style="LIVE"], .badge-style-type-live-now, .badge-style-type-live-now-alternate',
      ) !== null ||
      isLiveBadgeText(card);

    rawItems.push({
      videoId: anchorInfo.videoId,
      title,
      url: anchorInfo.href,
      channelName,
      isShort,
      isAd,
      isLive,
    });

    if (!cardByVideoId.has(anchorInfo.videoId)) {
      cardByVideoId.set(anchorInfo.videoId, card);
    }
  }

  return {
    videos: deduplicateVideos(rawItems),
    cardByVideoId,
  };
}

function isOwnCollectorTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") {
    return false;
  }
  let cur: object | null = target;
  while (cur) {
    const id = Reflect.get(cur, "id");
    if (id === COLLECTOR_BAR_ID || id === COLLECTOR_POPOVER_ID) {
      return true;
    }
    const className = Reflect.get(cur, "className");
    if (
      typeof className === "string" &&
      (className.includes(CARD_SELECT_WRAP_CLASS) ||
        className.includes("tubeshelf-toast"))
    ) {
      return true;
    }
    const parent: unknown = Reflect.get(cur, "parentElement");
    cur = parent && typeof parent === "object" ? parent : null;
  }
  return false;
}

function getStylePosition(element: Element): string {
  const styleObj = readProp(element, "style");
  const pos = readProp(styleObj, "position");
  return typeof pos === "string" ? pos : "";
}

function setStylePosition(element: Element, value: string): void {
  const styleObj = readProp(element, "style");
  if (typeof styleObj === "object" && styleObj !== null) {
    Reflect.set(styleObj, "position", value);
  }
}

export function createCollectorController(
  options: CollectorControllerOptions,
): CollectorController {
  const doc = options.doc ?? document;
  const win = options.win ?? window;
  const detectTheme = options.detectTheme ?? (() => detectYouTubeTheme(doc));
  const copyText = options.copyText ?? copyTextToClipboard;
  const settleIntervalMs = options.settleIntervalMs ?? 800;
  const maxIdleRounds = options.maxIdleRounds ?? 4;
  const debounceMs = options.mutationDebounceMs ?? 120;

  let started = false;
  let ownedLifecycleHub: YouTubeLifecycleHub | null = null;
  let unsubscribeDomMutation: (() => void) | null = null;
  let unsubscribeThemeChange: (() => void) | null = null;
  let unsubscribeNavigate: (() => void) | null = null;
  let unsubscribeState: (() => void) | null = null;

  let currentRouteKey = "";
  let userToggledShortsOnRoute = false;
  let excludeShorts =
    options.stateStore.getState()?.preferences.excludeShortsByDefault ?? true;
  let excludeAds = true;
  let excludeLive = true;
  let keyword = "";
  let copyFormat: VideoCopyFormat = "url";
  let selectionMode = false;
  const selectedIds = new Set<string>();
  let popoverOpen = false;

  let autoLoadPreset = 100;
  let isAutoLoading = false;
  let autoLoadAborted = false;
  let autoLoadTarget: number | null = null;
  let autoLoadCurrentCount = 0;
  let autoLoadWakeup: (() => void) | null = null;

  let latestPageKind: CollectorPageKind = "unsupported";
  let latestRawVideos: CollectedVideoItem[] = [];
  let latestFilteredVideos: CollectedVideoItem[] = [];
  let latestCardByVideoId = new Map<string, Element>();

  // Persistent toolbar DOM references
  let barEl: HTMLDivElement | null = null;
  let summaryEl: HTMLSpanElement | null = null;
  let keywordInputEl: HTMLInputElement | null = null;
  let shortsBtnEl: HTMLButtonElement | null = null;
  let autoLoadGroupEl: HTMLDivElement | null = null;
  let autoLoadSelectEl: HTMLSelectElement | null = null;
  let autoLoadAbortBtnEl: HTMLButtonElement | null = null;
  let selectionBtnEl: HTMLButtonElement | null = null;
  let formatSelectEl: HTMLSelectElement | null = null;
  let optionsBtnEl: HTMLButtonElement | null = null;
  let primaryCopyBtnEl: HTMLButtonElement | null = null;

  let popoverEl: HTMLDivElement | null = null;
  let popoverCountMetaEl: HTMLSpanElement | null = null;
  let adsToggleBtnEl: HTMLButtonElement | null = null;
  let liveToggleBtnEl: HTMLButtonElement | null = null;
  let chunkContainerEl: HTMLDivElement | null = null;

  function showToast(message: string): void {
    options.toast?.show(message, 3000);
  }

  function removeAllCardCheckboxes(): void {
    const existing = doc.querySelectorAll(`.${CARD_SELECT_WRAP_CLASS}`);
    for (const wrap of existing) {
      const card = wrap.parentElement;
      if (card?.hasAttribute("data-tubeshelf-prev-pos")) {
        const prev = card.getAttribute("data-tubeshelf-prev-pos") ?? "";
        setStylePosition(card, prev);
        card.removeAttribute("data-tubeshelf-prev-pos");
      }
      wrap.remove();
    }
  }

  function syncCardCheckboxes(): void {
    if (!selectionMode || latestPageKind === "unsupported") {
      removeAllCardCheckboxes();
      return;
    }

    const visibleFilteredIds = new Set(
      latestFilteredVideos.map((video) => video.videoId),
    );

    const existingWraps = doc.querySelectorAll(`.${CARD_SELECT_WRAP_CLASS}`);
    for (const wrap of existingWraps) {
      const vid = wrap.getAttribute(CARD_SELECT_ATTR) ?? "";
      const expectedCard = latestCardByVideoId.get(vid);
      if (!visibleFilteredIds.has(vid) || wrap.parentElement !== expectedCard) {
        const parent = wrap.parentElement;
        if (parent?.hasAttribute("data-tubeshelf-prev-pos")) {
          setStylePosition(
            parent,
            parent.getAttribute("data-tubeshelf-prev-pos") ?? "",
          );
          parent.removeAttribute("data-tubeshelf-prev-pos");
        }
        wrap.remove();
      } else {
        const checkbox = wrap.querySelector<HTMLInputElement>(
          "input.ts-card-select-checkbox",
        );
        if (checkbox) {
          checkbox.checked = selectedIds.has(vid);
        }
      }
    }

    for (const video of latestFilteredVideos) {
      const card = latestCardByVideoId.get(video.videoId);
      if (!card) {
        continue;
      }

      const existing = card.querySelector(
        `.${CARD_SELECT_WRAP_CLASS}[${CARD_SELECT_ATTR}="${video.videoId}"]`,
      );
      if (existing) {
        continue;
      }

      if (!getStylePosition(card)) {
        card.setAttribute("data-tubeshelf-prev-pos", "");
        setStylePosition(card, "relative");
      }

      const wrap = doc.createElement("label");
      wrap.className = `tubeshelf-root ${CARD_SELECT_WRAP_CLASS}`;
      wrap.setAttribute(CARD_SELECT_ATTR, video.videoId);
      wrap.title = t("collectorCardSelectTitle");

      const checkbox = doc.createElement("input");
      checkbox.type = "checkbox";
      checkbox.className = "ts-card-select-checkbox";
      checkbox.checked = selectedIds.has(video.videoId);
      checkbox.setAttribute(
        "aria-label",
        t("commonSelectChannelAria", video.title || video.videoId),
      );

      wrap.addEventListener("click", (event) => {
        event.stopPropagation();
      });
      checkbox.addEventListener("click", (event) => {
        event.stopPropagation();
      });
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) {
          selectedIds.add(video.videoId);
        } else {
          selectedIds.delete(video.videoId);
        }
        updateToolbarVisuals();
      });

      const labelText = doc.createElement("span");
      labelText.textContent = t("commonSelect");

      wrap.append(checkbox, labelText);
      card.insertBefore(wrap, card.firstChild);
    }
  }

  function closePopover(returnFocus = false): void {
    popoverOpen = false;
    if (popoverEl) {
      popoverEl.remove();
    }
    if (optionsBtnEl) {
      optionsBtnEl.setAttribute("aria-expanded", "false");
      if (returnFocus) {
        optionsBtnEl.focus();
      }
    }
  }

  function copyVideosWithFeedback(
    videos: readonly CollectedVideoItem[],
    emptyMessage: string,
  ): void {
    if (videos.length === 0) {
      showToast(emptyMessage);
      return;
    }

    const formatted = formatVideosForCopy(videos, copyFormat);
    if (!formatted) {
      showToast(emptyMessage);
      return;
    }

    void copyText(formatted, doc).then((copied) => {
      if (copied) {
        showToast(
          t("collectorCopiedToast", [
            videos.length,
            getVideoCopyFormatLabel(copyFormat),
          ]),
        );
      } else {
        showToast(t("commonClipboardCopyFailed"));
      }
    });
  }

  function updatePopoverContents(): void {
    if (!popoverEl) {
      return;
    }
    popoverEl.dataset.ytTheme = detectTheme();

    if (popoverCountMetaEl) {
      popoverCountMetaEl.textContent = t("collectorFilterMeta", [
        latestFilteredVideos.length,
        latestRawVideos.length,
      ]);
    }

    if (adsToggleBtnEl) {
      adsToggleBtnEl.setAttribute(
        "aria-pressed",
        excludeAds ? "true" : "false",
      );
    }
    if (liveToggleBtnEl) {
      liveToggleBtnEl.setAttribute(
        "aria-pressed",
        excludeLive ? "true" : "false",
      );
    }

    if (chunkContainerEl) {
      const frag = doc.createDocumentFragment();
      const disabled = latestFilteredVideos.length === 0;

      const top10Btn = doc.createElement("button");
      top10Btn.type = "button";
      top10Btn.className = "ts-collector-chunk-btn";
      top10Btn.textContent = t(
        "collectorTopCopyBtn",
        Math.min(10, latestFilteredVideos.length || 10),
      );
      top10Btn.disabled = disabled;
      top10Btn.addEventListener("click", () => {
        copyVideosWithFeedback(
          takeTopVideos(latestFilteredVideos, 10),
          t("collectorNoVideos"),
        );
      });

      const top20Btn = doc.createElement("button");
      top20Btn.type = "button";
      top20Btn.className = "ts-collector-chunk-btn";
      top20Btn.textContent = t(
        "collectorTopCopyBtn",
        Math.min(20, latestFilteredVideos.length || 20),
      );
      top20Btn.disabled = disabled;
      top20Btn.addEventListener("click", () => {
        copyVideosWithFeedback(
          takeTopVideos(latestFilteredVideos, 20),
          t("collectorNoVideos"),
        );
      });

      frag.append(top10Btn, top20Btn);

      const chunks = splitVideoChunks(
        latestFilteredVideos,
        NOTEBOOKLM_CHUNK_SIZE,
      );
      for (const chunk of chunks) {
        const chunkBtn = doc.createElement("button");
        chunkBtn.type = "button";
        chunkBtn.className = "ts-collector-chunk-btn";
        chunkBtn.textContent = t("collectorChunkCopyBtn", [
          chunk.label,
          chunk.items.length,
        ]);
        chunkBtn.addEventListener("click", () => {
          copyVideosWithFeedback(chunk.items, t("collectorNoVideos"));
        });
        frag.appendChild(chunkBtn);
      }

      chunkContainerEl.replaceChildren(frag);
    }
  }

  function ensurePopoverElements(): HTMLDivElement {
    if (popoverEl) {
      return popoverEl;
    }

    const popover = doc.createElement("div");
    popover.id = COLLECTOR_POPOVER_ID;
    popover.className = "tubeshelf-root ts-collector-popover";
    popover.setAttribute("role", "dialog");
    popover.setAttribute("aria-label", t("collectorPopoverAria"));
    popover.addEventListener("click", (event) => {
      event.stopPropagation();
    });

    const header = doc.createElement("div");
    header.className = "ts-collector-popover-header";

    const title = doc.createElement("span");
    title.className = "ts-collector-popover-title";
    title.textContent = t("collectorPopoverTitle");

    const closeBtn = doc.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "ts-popover-close";
    closeBtn.setAttribute("aria-label", t("collectorOptionsCloseAria"));
    closeBtn.appendChild(createCloseIcon(14));
    closeBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      closePopover(true);
    });

    header.append(title, closeBtn);

    const filterRow = doc.createElement("div");
    filterRow.className = "ts-collector-popover-row";

    const adsBtn = doc.createElement("button");
    adsBtn.type = "button";
    adsBtn.className = "ts-collector-pill";
    adsBtn.textContent = t("collectorFilterAds");
    adsBtn.addEventListener("click", () => {
      excludeAds = !excludeAds;
      refresh();
    });

    const liveBtn = doc.createElement("button");
    liveBtn.type = "button";
    liveBtn.className = "ts-collector-pill";
    liveBtn.textContent = t("collectorFilterLive");
    liveBtn.addEventListener("click", () => {
      excludeLive = !excludeLive;
      refresh();
    });

    const meta = doc.createElement("span");
    meta.className = "ts-collector-popover-meta";

    filterRow.append(adsBtn, liveBtn, meta);

    const chunkGrid = doc.createElement("div");
    chunkGrid.className = "ts-collector-chunk-grid";

    popover.append(header, filterRow, chunkGrid);

    popoverEl = popover;
    adsToggleBtnEl = adsBtn;
    liveToggleBtnEl = liveBtn;
    popoverCountMetaEl = meta;
    chunkContainerEl = chunkGrid;

    return popover;
  }

  function positionPopover(popover: HTMLDivElement): void {
    const anchor = optionsBtnEl;
    if (!anchor || typeof anchor.getBoundingClientRect !== "function") {
      return;
    }
    const rect = anchor.getBoundingClientRect();
    const width = 320;
    const viewportWidth = win.innerWidth || 1280;
    const left = Math.max(
      8,
      Math.min(rect.right - width, viewportWidth - width - 8),
    );
    const top = Math.max(8, rect.bottom + 6);
    popover.style.left = `${Math.round(left)}px`;
    popover.style.top = `${Math.round(top)}px`;
  }

  function togglePopover(): void {
    if (popoverOpen) {
      closePopover(false);
      return;
    }
    popoverOpen = true;
    const popover = ensurePopoverElements();
    updatePopoverContents();
    positionPopover(popover);
    const host = doc.body ?? doc.documentElement;
    if (host && popover.parentElement !== host) {
      host.appendChild(popover);
    }
    if (optionsBtnEl) {
      optionsBtnEl.setAttribute("aria-expanded", "true");
    }
  }

  function stopAutoLoad(aborted: boolean): void {
    if (!isAutoLoading) {
      return;
    }
    autoLoadAborted = aborted;
    autoLoadWakeup?.();
  }

  async function sleepInterruptible(ms: number): Promise<void> {
    if (autoLoadAborted) {
      return;
    }
    await new Promise<void>((resolve) => {
      let timerId: number | null = null;
      const done = (): void => {
        if (timerId !== null) {
          win.clearTimeout(timerId);
          timerId = null;
        }
        autoLoadWakeup = null;
        resolve();
      };
      autoLoadWakeup = done;
      timerId = win.setTimeout(done, ms);
    });
  }

  async function startAutoLoad(rawTarget: number): Promise<void> {
    if (isAutoLoading || latestPageKind !== "channel_videos") {
      return;
    }

    const target = clampAutoLoadTarget(rawTarget);
    const startRoute = currentRouteKey;
    isAutoLoading = true;
    autoLoadAborted = false;
    autoLoadTarget = target;
    autoLoadCurrentCount = latestRawVideos.length;
    updateToolbarVisuals();

    let idleRounds = 0;
    let prevCount = latestRawVideos.length;
    let prevHeight = doc.documentElement.scrollHeight ?? 0;

    void logger.info("Started channel auto-scroll collector", {
      target,
      initialCount: prevCount,
    });

    try {
      for (let round = 0; round < 120; round += 1) {
        if (autoLoadAborted || !started) {
          break;
        }
        const activeKind = classifyCollectorPage(win.location.pathname);
        if (
          activeKind !== "channel_videos" ||
          win.location.pathname !== startRoute
        ) {
          autoLoadAborted = true;
          break;
        }

        const extracted = extractPageVideos(doc, "channel_videos");
        autoLoadCurrentCount = extracted.videos.length;
        latestRawVideos = extracted.videos;
        latestCardByVideoId = extracted.cardByVideoId;
        latestFilteredVideos = filterCollectedVideos(latestRawVideos, {
          excludeShorts,
          excludeAds,
          excludeLive,
          keyword,
        });
        updateToolbarVisuals();
        syncCardCheckboxes();

        if (extracted.videos.length >= target) {
          break;
        }

        const currentHeight = doc.documentElement.scrollHeight ?? 0;
        if (
          round > 0 &&
          extracted.videos.length <= prevCount &&
          currentHeight <= prevHeight
        ) {
          idleRounds += 1;
          if (idleRounds >= maxIdleRounds) {
            break;
          }
        } else {
          idleRounds = 0;
        }

        prevCount = extracted.videos.length;
        prevHeight = currentHeight;

        if (typeof win.scrollTo === "function") {
          win.scrollTo(0, currentHeight);
        }

        await sleepInterruptible(settleIntervalMs);
      }
    } finally {
      const wasAborted = autoLoadAborted;
      const finalExtracted = extractPageVideos(doc, latestPageKind);
      latestRawVideos = finalExtracted.videos;
      latestCardByVideoId = finalExtracted.cardByVideoId;
      latestFilteredVideos = filterCollectedVideos(latestRawVideos, {
        excludeShorts,
        excludeAds,
        excludeLive,
        keyword,
      });

      const finalCount = latestRawVideos.length;
      isAutoLoading = false;
      autoLoadTarget = null;
      autoLoadCurrentCount = finalCount;
      autoLoadAborted = false;
      autoLoadWakeup = null;

      updateToolbarVisuals();
      syncCardCheckboxes();

      void logger.info("Finished channel auto-scroll collector", {
        aborted: wasAborted,
        finalCount,
      });

      if (wasAborted) {
        showToast(t("collectorAutoLoadAborted", finalCount));
      } else {
        showToast(t("collectorAutoLoadDone", finalCount));
      }
    }
  }

  function ensureBarElements(): HTMLDivElement {
    if (barEl) {
      return barEl;
    }

    const bar = doc.createElement("div");
    bar.id = COLLECTOR_BAR_ID;
    bar.className = "tubeshelf-root ts-collector-bar";
    bar.setAttribute("role", "region");
    bar.setAttribute("aria-label", t("collectorToolbarAria"));

    const left = doc.createElement("div");
    left.className = "ts-collector-left";

    const badge = doc.createElement("span");
    badge.className = "ts-collector-badge";
    badge.append(createLinkIcon(14), doc.createTextNode(t("brandName")));

    const summary = doc.createElement("span");
    summary.className = "ts-collector-summary";

    left.append(badge, summary);

    const controls = doc.createElement("div");
    controls.className = "ts-collector-controls";

    const kwInput = doc.createElement("input");
    kwInput.type = "search";
    kwInput.className = "ts-collector-input";
    kwInput.placeholder = t("collectorTitleFilterPlaceholder");
    kwInput.setAttribute("aria-label", t("collectorTitleFilterAria"));
    kwInput.addEventListener("input", () => {
      keyword = kwInput.value;
      refresh();
    });

    const shortsBtn = doc.createElement("button");
    shortsBtn.type = "button";
    shortsBtn.className = "ts-collector-pill";
    shortsBtn.textContent = t("collectorFilterShorts");
    shortsBtn.setAttribute("aria-pressed", excludeShorts ? "true" : "false");
    shortsBtn.addEventListener("click", () => {
      userToggledShortsOnRoute = true;
      excludeShorts = !excludeShorts;
      refresh();
    });

    const autoLoadGroup = doc.createElement("div");
    autoLoadGroup.className = "ts-collector-autoload-group";

    const autoLoadTriggerBtn = doc.createElement("button");
    autoLoadTriggerBtn.type = "button";
    autoLoadTriggerBtn.className = "ts-collector-autoload-btn";
    autoLoadTriggerBtn.textContent = t("collectorAutoLoadTrigger");
    autoLoadTriggerBtn.addEventListener("click", () => {
      void startAutoLoad(autoLoadPreset);
    });

    const autoLoadSelect = doc.createElement("select");
    autoLoadSelect.className = "ts-collector-autoload-select";
    autoLoadSelect.setAttribute("aria-label", t("collectorAutoLoadTargetAria"));
    for (const preset of AUTO_LOAD_PRESETS) {
      const opt = doc.createElement("option");
      opt.value = String(preset);
      opt.textContent =
        preset === 500
          ? t("collectorAutoLoadPresetMax", preset)
          : t("collectorAutoLoadPresetCount", preset);
      if (preset === autoLoadPreset) {
        opt.selected = true;
      }
      autoLoadSelect.appendChild(opt);
    }
    autoLoadSelect.value = String(autoLoadPreset);
    autoLoadSelect.addEventListener("change", () => {
      const parsed = Number.parseInt(autoLoadSelect.value, 10);
      autoLoadPreset = clampAutoLoadTarget(parsed);
      void startAutoLoad(autoLoadPreset);
    });

    autoLoadGroup.append(autoLoadTriggerBtn, autoLoadSelect);

    const autoLoadAbortBtn = doc.createElement("button");
    autoLoadAbortBtn.type = "button";
    autoLoadAbortBtn.className = "ts-collector-pill ts-collector-abort-btn";
    autoLoadAbortBtn.dataset.loading = "true";
    autoLoadAbortBtn.hidden = true;
    autoLoadAbortBtn.addEventListener("click", () => {
      stopAutoLoad(true);
    });

    const selectionBtn = doc.createElement("button");
    selectionBtn.type = "button";
    selectionBtn.className = "ts-collector-pill";
    selectionBtn.append(
      createCheckSquareIcon(13),
      doc.createTextNode(t("collectorSelectionMode")),
    );
    selectionBtn.setAttribute("aria-pressed", "false");
    selectionBtn.addEventListener("click", () => {
      selectionMode = !selectionMode;
      if (!selectionMode) {
        selectedIds.clear();
      }
      refresh();
    });

    const formatSelect = doc.createElement("select");
    formatSelect.className = "ts-collector-select";
    formatSelect.setAttribute("aria-label", t("collectorCopyFormatAria"));
    const formatOptions: Array<{ value: VideoCopyFormat; label: string }> = [
      { value: "url", label: t("collectorFormatUrl") },
      { value: "title", label: t("collectorFormatTitle") },
      { value: "markdown", label: t("collectorFormatMarkdown") },
    ];
    for (const item of formatOptions) {
      const opt = doc.createElement("option");
      opt.value = item.value;
      opt.textContent = item.label;
      if (item.value === copyFormat) {
        opt.selected = true;
      }
      formatSelect.appendChild(opt);
    }
    formatSelect.value = copyFormat;
    formatSelect.addEventListener("change", () => {
      const val = formatSelect.value;
      if (val === "url" || val === "title" || val === "markdown") {
        copyFormat = val;
      }
    });

    const optionsBtn = doc.createElement("button");
    optionsBtn.type = "button";
    optionsBtn.className = "ts-collector-pill";
    optionsBtn.textContent = t("collectorOptionsToggle");
    optionsBtn.setAttribute("aria-expanded", "false");
    optionsBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      togglePopover();
    });

    const primaryCopyBtn = doc.createElement("button");
    primaryCopyBtn.type = "button";
    primaryCopyBtn.className = "ts-collector-primary-btn";
    primaryCopyBtn.addEventListener("click", () => {
      const selectedVideos = getSelectedFilteredVideos();
      if (selectionMode && selectedVideos.length > 0) {
        copyVideosWithFeedback(selectedVideos, t("collectorNoSelectedVideos"));
        return;
      }
      const batch = takeTopVideos(latestFilteredVideos, NOTEBOOKLM_CHUNK_SIZE);
      copyVideosWithFeedback(batch, t("collectorNoVideos"));
    });

    controls.append(
      kwInput,
      shortsBtn,
      autoLoadGroup,
      autoLoadAbortBtn,
      selectionBtn,
      formatSelect,
      optionsBtn,
      primaryCopyBtn,
    );

    bar.append(left, controls);

    barEl = bar;
    summaryEl = summary;
    keywordInputEl = kwInput;
    shortsBtnEl = shortsBtn;
    autoLoadGroupEl = autoLoadGroup;
    autoLoadSelectEl = autoLoadSelect;
    autoLoadAbortBtnEl = autoLoadAbortBtn;
    selectionBtnEl = selectionBtn;
    formatSelectEl = formatSelect;
    optionsBtnEl = optionsBtn;
    primaryCopyBtnEl = primaryCopyBtn;

    return bar;
  }

  function getSelectedFilteredVideos(): CollectedVideoItem[] {
    if (selectedIds.size === 0) {
      return [];
    }
    return latestFilteredVideos.filter((video) =>
      selectedIds.has(video.videoId),
    );
  }

  function updateToolbarVisuals(): void {
    if (!barEl) {
      return;
    }

    barEl.dataset.ytTheme = detectTheme();

    const selectedVideos = getSelectedFilteredVideos();
    if (summaryEl) {
      const pageLabel = getCollectorPageLabel(latestPageKind);
      const countPart = t("collectorSummaryCount", [
        pageLabel,
        latestFilteredVideos.length,
      ]);
      summaryEl.textContent =
        selectionMode && selectedVideos.length > 0
          ? t("collectorSummarySelected", [countPart, selectedVideos.length])
          : countPart;
    }

    if (keywordInputEl && keywordInputEl.value !== keyword) {
      keywordInputEl.value = keyword;
    }

    if (shortsBtnEl) {
      shortsBtnEl.setAttribute(
        "aria-pressed",
        excludeShorts ? "true" : "false",
      );
    }

    if (selectionBtnEl) {
      selectionBtnEl.setAttribute(
        "aria-pressed",
        selectionMode ? "true" : "false",
      );
    }

    if (formatSelectEl && formatSelectEl.value !== copyFormat) {
      formatSelectEl.value = copyFormat;
    }

    const isChannelVideos = latestPageKind === "channel_videos";
    if (autoLoadGroupEl) {
      autoLoadGroupEl.hidden = !isChannelVideos || isAutoLoading;
    }
    if (autoLoadSelectEl && autoLoadSelectEl.value !== String(autoLoadPreset)) {
      autoLoadSelectEl.value = String(autoLoadPreset);
    }
    if (autoLoadAbortBtnEl) {
      autoLoadAbortBtnEl.hidden = !isChannelVideos || !isAutoLoading;
      if (isAutoLoading && autoLoadTarget !== null) {
        autoLoadAbortBtnEl.textContent = t("collectorAutoLoadProgress", [
          autoLoadCurrentCount,
          autoLoadTarget,
        ]);
      }
    }

    if (primaryCopyBtnEl) {
      primaryCopyBtnEl.replaceChildren();
      primaryCopyBtnEl.appendChild(createCopyIcon(14));

      let label: string;
      if (selectionMode && selectedVideos.length > 0) {
        label = t("collectorCopySelectedBtn", selectedVideos.length);
        primaryCopyBtnEl.disabled = false;
      } else if (latestFilteredVideos.length === 0) {
        label = t("collectorCopyTop50Btn");
        primaryCopyBtnEl.disabled = true;
      } else if (latestFilteredVideos.length <= NOTEBOOKLM_CHUNK_SIZE) {
        label = t("collectorCopyCountBtn", latestFilteredVideos.length);
        primaryCopyBtnEl.disabled = false;
      } else {
        label = t("collectorCopyTop50Btn");
        primaryCopyBtnEl.disabled = false;
      }

      primaryCopyBtnEl.appendChild(doc.createTextNode(label));
    }

    if (popoverOpen) {
      updatePopoverContents();
    }
  }

  function cleanupUi(): void {
    closePopover(false);
    removeAllCardCheckboxes();
    if (barEl) {
      barEl.remove();
    }
  }

  function syncRouteState(): void {
    const pathname = win.location.pathname;
    if (pathname === currentRouteKey) {
      return;
    }

    if (isAutoLoading) {
      stopAutoLoad(true);
    }

    currentRouteKey = pathname;
    userToggledShortsOnRoute = false;
    excludeShorts =
      options.stateStore.getState()?.preferences.excludeShortsByDefault ?? true;
    excludeAds = true;
    excludeLive = true;
    keyword = "";
    selectionMode = false;
    selectedIds.clear();
    closePopover(false);
  }

  function refresh(): void {
    syncRouteState();

    const pageKind = classifyCollectorPage(win.location.pathname);
    latestPageKind = pageKind;

    if (pageKind === "unsupported") {
      latestRawVideos = [];
      latestFilteredVideos = [];
      latestCardByVideoId = new Map();
      cleanupUi();
      return;
    }

    const mountContainer = resolveMountContainer(doc, pageKind);
    if (!mountContainer) {
      cleanupUi();
      return;
    }

    const extracted = extractPageVideos(doc, pageKind);
    latestRawVideos = extracted.videos;
    latestCardByVideoId = extracted.cardByVideoId;
    latestFilteredVideos = filterCollectedVideos(latestRawVideos, {
      excludeShorts,
      excludeAds,
      excludeLive,
      keyword,
    });

    const bar = ensureBarElements();
    const firstChild = mountContainer.firstElementChild;
    if (bar.parentElement !== mountContainer || firstChild !== bar) {
      mountContainer.insertBefore(bar, firstChild);
    }

    updateToolbarVisuals();
    syncCardCheckboxes();
  }

  function collectSnapshot(): CollectorPageSnapshot {
    const pageKind = classifyCollectorPage(win.location.pathname);
    if (pageKind === "unsupported") {
      return {
        pageKind,
        pageUrl: win.location.href ?? "",
        pageTitle: doc.title ?? "",
        videos: [],
        isAutoLoading: false,
        autoLoadTarget: null,
      };
    }

    const extracted = extractPageVideos(doc, pageKind);
    latestPageKind = pageKind;
    latestRawVideos = extracted.videos;
    latestCardByVideoId = extracted.cardByVideoId;

    return {
      pageKind,
      pageUrl: win.location.href ?? "",
      pageTitle: doc.title ?? "",
      videos: latestRawVideos,
      isAutoLoading,
      autoLoadTarget,
    };
  }

  const handleNavigateFinish = (): void => {
    refresh();
  };

  const handleDocumentClick = (event: Event): void => {
    if (!popoverOpen) {
      return;
    }
    if (isOwnCollectorTarget(event.target)) {
      return;
    }
    closePopover(false);
  };

  const handleDocumentKeydown = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && popoverOpen) {
      event.preventDefault();
      closePopover(true);
    }
  };

  function start(): void {
    if (started) {
      refresh();
      return;
    }
    started = true;

    unsubscribeState = options.stateStore.subscribe((nextState) => {
      if (!userToggledShortsOnRoute && nextState) {
        excludeShorts = nextState.preferences.excludeShortsByDefault;
      }
      refresh();
    });

    doc.addEventListener("click", handleDocumentClick);
    doc.addEventListener("keydown", handleDocumentKeydown);

    if (!options.lifecycleHub && !ownedLifecycleHub) {
      ownedLifecycleHub = createYouTubeLifecycleHub({
        doc,
        win,
        detectTheme,
      });
    }
    const hub = options.lifecycleHub ?? ownedLifecycleHub;
    if (!hub) {
      return;
    }

    unsubscribeNavigate = hub.onNavigateFinish(handleNavigateFinish);
    unsubscribeDomMutation = hub.onDomMutation(refresh, { debounceMs });
    unsubscribeThemeChange = hub.onThemeChange((theme) => {
      if (barEl) {
        barEl.dataset.ytTheme = theme;
      }
      if (popoverEl) {
        popoverEl.dataset.ytTheme = theme;
      }
    });

    refresh();
  }

  function dispose(): void {
    started = false;
    stopAutoLoad(true);
    doc.removeEventListener("click", handleDocumentClick);
    doc.removeEventListener("keydown", handleDocumentKeydown);
    unsubscribeState?.();
    unsubscribeState = null;
    unsubscribeDomMutation?.();
    unsubscribeDomMutation = null;
    unsubscribeThemeChange?.();
    unsubscribeThemeChange = null;
    unsubscribeNavigate?.();
    unsubscribeNavigate = null;
    ownedLifecycleHub?.dispose();
    ownedLifecycleHub = null;
    cleanupUi();
    barEl = null;
    popoverEl = null;
  }

  return {
    start,
    refresh,
    collectSnapshot,
    dispose,
  };
}
