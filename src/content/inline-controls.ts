import {
  type ChannelRecord,
  classifyYouTubePage,
  extractHandleFromUrl,
  findChannelByIdOrHandle,
  getSortedCategories,
  isValidChannelId,
  normalizeChannelAvatarUrl,
  normalizeYoutubeChannelUrl,
  type ScannedChannel,
  type TubeShelfState,
} from "../domain";
import {
  type ContentStateStore,
  createLogger,
  type RuntimeMessage,
  type RuntimeResponse,
  requestRuntime,
  sendRuntimeMessage,
  t,
} from "../shared";
import {
  createCloseIcon,
  createFolderIcon,
  createPlusIcon,
  createStarIcon,
  detectYouTubeTheme,
  type ToastController,
  type TubeShelfTheme,
} from "../ui";
import {
  createYouTubeLifecycleHub,
  type YouTubeLifecycleHub,
} from "./page-lifecycle";
import {
  defaultYouTubePageReader,
  extractChannelIdFromHref,
  firstVisible,
  type YouTubePageReader,
} from "./youtube-dom";

export const INLINE_CONTROLS_ID = "tubeshelf-inline-controls";
export const CLASSIFY_POPOVER_ID = "tubeshelf-classify-popover";

const logger = createLogger("inline-controls");

export interface InlineControlsOptions {
  stateStore: ContentStateStore;
  doc?: Document;
  win?: Window;
  detectTheme?: () => TubeShelfTheme;
  sendMessage?: (message: RuntimeMessage) => Promise<RuntimeResponse>;
  toast?: ToastController;
  now?: () => string;
  mutationDebounceMs?: number;
  pageReader?: YouTubePageReader;
  lifecycleHub?: YouTubeLifecycleHub;
}

export interface InlineControlsController {
  start(): void;
  refresh(): void;
  dispose(): void;
}

function resolveWatchPageChannel(
  doc: Document,
  state: TubeShelfState | null,
  pageReader: YouTubePageReader,
): ScannedChannel | null {
  const polymerChannel = pageReader.readWatchChannelData(doc);
  if (polymerChannel) {
    return polymerChannel;
  }

  const flexy =
    firstVisible(doc.querySelectorAll("ytd-watch-flexy")) ??
    doc.querySelector("ytd-watch-flexy");
  const ownerEl =
    firstVisible(
      doc.querySelectorAll(
        "ytd-watch-flexy #owner ytd-video-owner-renderer, ytd-watch-metadata ytd-video-owner-renderer, ytd-video-owner-renderer",
      ),
    ) ?? doc.querySelector("ytd-video-owner-renderer");

  // Fallback to DOM inspection within owner section
  const scope: ParentNode = ownerEl ?? flexy ?? doc;
  const channelLink =
    scope.querySelector<HTMLAnchorElement>("a[href*='/channel/UC']") ??
    scope.querySelector<HTMLAnchorElement>("a[href*='/@']");
  const href = channelLink?.getAttribute("href") ?? "";
  const nameEl = scope.querySelector(
    "ytd-channel-name #text, #channel-name #text",
  );
  const domName =
    nameEl?.textContent?.trim() || channelLink?.textContent?.trim() || "";
  const domHandle = extractHandleFromUrl(href);

  const imgEl = scope.querySelector<HTMLImageElement>(
    "#avatar img, yt-img-shadow img",
  );
  const domAvatar = normalizeChannelAvatarUrl(
    imgEl?.currentSrc || imgEl?.getAttribute("src") || "",
  );

  let channelId = extractChannelIdFromHref(href);
  if (!channelId && state) {
    channelId =
      findChannelByIdOrHandle(state.channels, {
        handle: domHandle,
        name: domName,
      })?.id ?? "";
  }

  if (!isValidChannelId(channelId)) {
    return null;
  }

  return {
    id: channelId,
    name: domName || domHandle || channelId,
    handle: domHandle,
    url: normalizeYoutubeChannelUrl(href, channelId),
    avatarUrl: domAvatar,
  };
}

function resolveWatchMountAnchor(doc: Document): Element | null {
  const selectors = [
    "ytd-watch-flexy #owner #subscribe-button",
    "ytd-watch-metadata #owner #subscribe-button",
    "ytd-watch-flexy #subscribe-button",
    "#owner #subscribe-button",
    "ytd-watch-metadata #subscribe-button",
  ];
  for (const selector of selectors) {
    const visible = firstVisible(doc.querySelectorAll(selector));
    if (visible?.parentElement) {
      return visible;
    }
  }
  return null;
}

function readHeadChannelMeta(doc: Document): {
  channelId: string;
  canonicalUrl: string;
} {
  const metaEl = doc.querySelector('meta[itemprop="channelId"]');
  const metaContent = metaEl?.getAttribute("content")?.trim() ?? "";
  const canonicalEl = doc.querySelector('link[rel="canonical"]');
  const canonicalUrl = canonicalEl?.getAttribute("href")?.trim() ?? "";
  const canonicalId = extractChannelIdFromHref(canonicalUrl);

  const channelId = isValidChannelId(metaContent) ? metaContent : canonicalId;
  return { channelId, canonicalUrl };
}

function resolveBrowsePageChannel(
  doc: Document,
  pathname: string,
  state: TubeShelfState | null,
  pageReader: YouTubePageReader,
): ScannedChannel | null {
  const polymerChannel = pageReader.readBrowseChannelData(doc);
  if (polymerChannel) {
    return polymerChannel;
  }

  const browseEl =
    firstVisible(
      doc.querySelectorAll('ytd-browse[page-subtype="channels"], ytd-browse'),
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

  const pathnameId = extractChannelIdFromHref(pathname);
  const pathnameHandle = extractHandleFromUrl(pathname);
  const headerScope: ParentNode = headerEl ?? browseEl ?? doc;

  const titleEl = headerScope.querySelector(
    "#channel-name #text, yt-dynamic-text-view-model h1, h1#title, h1",
  );
  const domName = titleEl?.textContent?.trim() ?? "";
  const imgEl = headerScope.querySelector<HTMLImageElement>(
    "#avatar img, yt-avatar-shape img, img.yt-core-image",
  );
  const domAvatar = normalizeChannelAvatarUrl(
    imgEl?.currentSrc || imgEl?.getAttribute("src") || "",
  );

  const stateMatch = state
    ? findChannelByIdOrHandle(state.channels, {
        channelId: pathnameId,
        handle: pathnameHandle,
        name: pathnameId || pathnameHandle ? undefined : domName,
      })
    : null;

  const headMeta = readHeadChannelMeta(doc);
  const headMatchesPath =
    (pathnameId.length > 0 && headMeta.channelId === pathnameId) ||
    (pathnameHandle.length > 0 &&
      headMeta.canonicalUrl
        .toLowerCase()
        .includes(pathnameHandle.toLowerCase()));

  const resolvedId =
    pathnameId ||
    stateMatch?.id ||
    (headMatchesPath || !pathnameHandle ? headMeta.channelId : "");

  if (!isValidChannelId(resolvedId)) {
    return null;
  }

  const resolvedHandle = pathnameHandle || stateMatch?.handle || "";
  const rawUrl = resolvedHandle
    ? `/${resolvedHandle}`
    : `/channel/${resolvedId}`;

  return {
    id: resolvedId,
    name: domName || stateMatch?.name || resolvedHandle || resolvedId,
    handle: resolvedHandle,
    url: normalizeYoutubeChannelUrl(rawUrl, resolvedId),
    avatarUrl: domAvatar || stateMatch?.avatarUrl || "",
  };
}

function resolveChannelMountAnchor(doc: Document): Element | null {
  const browseRoot: ParentNode =
    firstVisible(
      doc.querySelectorAll('ytd-browse[page-subtype="channels"], ytd-browse'),
    ) ?? doc;

  const pageHeaderAction = firstVisible(
    browseRoot.querySelectorAll(
      "yt-page-header-renderer .ytFlexibleActionsViewModelAction",
    ),
  );
  if (
    pageHeaderAction?.querySelector("yt-subscribe-button-view-model") &&
    pageHeaderAction.parentElement
  ) {
    return pageHeaderAction;
  }

  const selectors = [
    "yt-page-header-renderer yt-subscribe-button-view-model",
    "#channel-header #buttons #subscribe-button",
    "#inner-header-container #subscribe-button",
    "ytd-c4-tabbed-header-renderer #subscribe-button",
    "#channel-header ytd-subscribe-button-renderer",
    "#inner-header-container ytd-subscribe-button-renderer",
    "yt-page-header-renderer ytd-subscribe-button-renderer",
  ];
  for (const selector of selectors) {
    const match = firstVisible(browseRoot.querySelectorAll(selector));
    if (match?.parentElement) {
      return match;
    }
  }
  return null;
}

function toRecordFromScanned(scanned: ScannedChannel): ChannelRecord {
  return {
    id: scanned.id,
    name: scanned.name,
    handle: scanned.handle,
    url: scanned.url,
    avatarUrl: scanned.avatarUrl,
    favorite: false,
    categoryIds: [],
    addedAt: "",
    updatedAt: "",
  };
}

/**
 * Creates the inline `[★]` and `[📁 분류]` pill buttons and floating checklist popover controller.
 */
export function createInlineControlsController(
  options: InlineControlsOptions,
): InlineControlsController {
  const doc = options.doc ?? document;
  const win = options.win ?? window;
  const detectTheme = options.detectTheme ?? (() => detectYouTubeTheme(doc));
  const pageReader = options.pageReader ?? defaultYouTubePageReader;
  const sendMessage = options.sendMessage ?? sendRuntimeMessage;
  const now = options.now ?? (() => new Date().toISOString());
  const debounceMs = options.mutationDebounceMs ?? 80;

  let controlsEl: HTMLDivElement | null = null;
  let starBtn: HTMLButtonElement | null = null;
  let starIconWrap: HTMLSpanElement | null = null;
  let classifyBtn: HTMLButtonElement | null = null;
  let classifyLabelEl: HTMLSpanElement | null = null;

  let popoverEl: HTMLDivElement | null = null;
  let popoverTitleEl: HTMLSpanElement | null = null;
  let popoverListEl: HTMLDivElement | null = null;
  let newCategoryInput: HTMLInputElement | null = null;
  let newCategorySubmitBtn: HTMLButtonElement | null = null;

  let activeScanned: ScannedChannel | null = null;
  let isPopoverOpen = false;
  let isMutating = false;

  let unsubscribeState: (() => void) | null = null;
  let ownedLifecycleHub: YouTubeLifecycleHub | null = null;
  let unsubscribeDomMutation: (() => void) | null = null;
  let unsubscribeThemeChange: (() => void) | null = null;
  let unsubscribeNavigate: (() => void) | null = null;
  let started = false;

  function showMessage(text: string): void {
    options.toast?.show(text);
  }

  function removeDuplicates(id: string, keep: Element | null): void {
    for (const node of doc.querySelectorAll(`#${id}`)) {
      if (node !== keep) {
        node.remove();
      }
    }
  }

  function getActiveChannelState(
    scanned: ScannedChannel,
    state: TubeShelfState | null,
  ): ChannelRecord {
    const stored = state?.channels.find((ch) => ch.id === scanned.id);
    return stored ?? toRecordFromScanned(scanned);
  }

  function isOwnElement(node: unknown): boolean {
    if (!node) {
      return false;
    }
    const checkContains = (root: Element | null): boolean => {
      if (!root) {
        return false;
      }
      if (node === root) {
        return true;
      }
      return (
        typeof Node !== "undefined" &&
        node instanceof Node &&
        root.contains(node)
      );
    };
    return checkContains(controlsEl) || checkContains(popoverEl);
  }

  function closePopover(restoreFocus = false): void {
    isPopoverOpen = false;
    if (classifyBtn) {
      classifyBtn.setAttribute("aria-expanded", "false");
    }
    if (popoverEl) {
      popoverEl.remove();
    }
    if (restoreFocus) {
      classifyBtn?.focus();
    }
  }

  function removeControlsAndPopover(): void {
    closePopover(false);
    activeScanned = null;
    controlsEl?.remove();
    removeDuplicates(INLINE_CONTROLS_ID, null);
    removeDuplicates(CLASSIFY_POPOVER_ID, null);
  }

  async function ensureChannelStored(
    scanned: ScannedChannel,
  ): Promise<TubeShelfState | null> {
    const current = options.stateStore.getState();
    if (current?.channels.some((ch) => ch.id === scanned.id)) {
      return current;
    }

    const result = await requestRuntime(
      {
        type: "TUBESHELF_UPSERT_CHANNEL",
        channel: scanned,
        nowIso: now(),
      },
      "errUpsertChannel",
      sendMessage,
    );
    if (!result.ok) {
      showMessage(result.error);
      return null;
    }
    options.stateStore.setState(result.data.state);
    return result.data.state;
  }

  function setBusyState(busy: boolean): void {
    isMutating = busy;
    if (starBtn) {
      starBtn.disabled = busy;
    }
    if (newCategoryInput) {
      newCategoryInput.disabled = busy;
    }
    if (newCategorySubmitBtn) {
      newCategorySubmitBtn.disabled = busy;
    }
    if (popoverListEl) {
      for (const box of popoverListEl.querySelectorAll<HTMLInputElement>(
        'input[type="checkbox"]',
      )) {
        box.disabled = busy;
      }
    }
  }

  async function handleToggleFavorite(): Promise<void> {
    if (!activeScanned || isMutating) {
      return;
    }
    const target = activeScanned;
    setBusyState(true);
    try {
      const ensured = await ensureChannelStored(target);
      if (!ensured) {
        return;
      }
      const result = await requestRuntime(
        {
          type: "TUBESHELF_TOGGLE_FAVORITE",
          channelId: target.id,
        },
        "errToggleFavorite",
        sendMessage,
      );
      if (!result.ok) {
        showMessage(result.error);
        return;
      }
      options.stateStore.setState(result.data.state);
      const updated = result.data.state.channels.find(
        (ch) => ch.id === target.id,
      );
      showMessage(
        updated?.favorite
          ? t("inlineFavAddedToast")
          : t("inlineFavRemovedToast"),
      );
    } catch (error) {
      await logger.warn("Inline favorite toggle failed", {
        channelId: target.id,
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setBusyState(false);
    }
  }

  async function handleToggleCategory(
    categoryId: string,
    checked: boolean,
  ): Promise<void> {
    if (!activeScanned || isMutating) {
      return;
    }
    const target = activeScanned;
    setBusyState(true);
    try {
      const ensured = await ensureChannelStored(target);
      if (!ensured) {
        return;
      }
      const record = getActiveChannelState(target, ensured);
      const nextIds = checked
        ? Array.from(new Set([...record.categoryIds, categoryId]))
        : record.categoryIds.filter((id) => id !== categoryId);

      const result = await requestRuntime(
        {
          type: "TUBESHELF_SET_CHANNEL_CATEGORIES",
          channelId: target.id,
          categoryIds: nextIds,
        },
        "errSaveCategories",
        sendMessage,
      );
      if (!result.ok) {
        showMessage(result.error);
        return;
      }
      options.stateStore.setState(result.data.state);
    } catch (error) {
      await logger.warn("Inline category toggle failed", {
        channelId: target.id,
        categoryId,
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setBusyState(false);
    }
  }

  async function handleCreateAndAssignCategory(): Promise<void> {
    if (!activeScanned || !newCategoryInput || isMutating) {
      return;
    }
    const trimmed = newCategoryInput.value.trim();
    if (trimmed.length === 0) {
      return;
    }
    const target = activeScanned;
    setBusyState(true);
    try {
      const prevCategories = options.stateStore.getState()?.categories ?? [];
      const prevIds = new Set(prevCategories.map((cat) => cat.id));

      const createRes = await requestRuntime(
        {
          type: "TUBESHELF_CREATE_CATEGORY",
          name: trimmed,
        },
        "errCreateCategory",
        sendMessage,
      );
      if (!createRes.ok) {
        showMessage(createRes.error);
        return;
      }

      options.stateStore.setState(createRes.data.state);
      const createdCategory =
        createRes.data.state.categories.find((cat) => !prevIds.has(cat.id)) ??
        createRes.data.state.categories.find((cat) => cat.name === trimmed);

      newCategoryInput.value = "";
      if (!createdCategory) {
        return;
      }

      const ensured = await ensureChannelStored(target);
      if (!ensured) {
        return;
      }
      const record = getActiveChannelState(target, ensured);
      const nextCategoryIds = Array.from(
        new Set([...record.categoryIds, createdCategory.id]),
      );
      const assignRes = await requestRuntime(
        {
          type: "TUBESHELF_SET_CHANNEL_CATEGORIES",
          channelId: target.id,
          categoryIds: nextCategoryIds,
        },
        "errAssignCategory",
        sendMessage,
      );
      if (!assignRes.ok) {
        showMessage(assignRes.error);
        return;
      }
      options.stateStore.setState(assignRes.data.state);
      showMessage(t("inlineCategoryAssignedToast", createdCategory.name));
    } catch (error) {
      await logger.warn("Inline create category failed", {
        channelId: target.id,
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setBusyState(false);
    }
  }

  function ensurePopoverElements(): HTMLDivElement {
    if (popoverEl) {
      return popoverEl;
    }

    const popover = doc.createElement("div");
    popover.id = CLASSIFY_POPOVER_ID;
    popover.className = "tubeshelf-root ts-popover";
    popover.setAttribute("role", "dialog");
    popover.setAttribute("aria-label", t("inlinePopoverAria"));

    const header = doc.createElement("div");
    header.className = "ts-popover-header";

    const title = doc.createElement("span");
    title.className = "ts-popover-title";

    const closeBtn = doc.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "ts-popover-close";
    closeBtn.setAttribute("aria-label", t("commonClose"));
    closeBtn.appendChild(createCloseIcon(14));
    closeBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      closePopover(true);
    });

    header.append(title, closeBtn);

    const list = doc.createElement("div");
    list.className = "ts-popover-list";

    const form = doc.createElement("form");
    form.className = "ts-popover-form";

    const input = doc.createElement("input");
    input.type = "text";
    input.className = "ts-popover-input";
    input.placeholder = t("commonNewCategoryPlaceholder");
    input.setAttribute("aria-label", t("commonNewCategoryAria"));

    const addBtn = doc.createElement("button");
    addBtn.type = "submit";
    addBtn.className = "ts-popover-add-btn";
    addBtn.append(createPlusIcon(13), doc.createTextNode(t("commonAdd")));

    form.append(input, addBtn);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void handleCreateAndAssignCategory();
    });

    popover.addEventListener("click", (event) => {
      event.stopPropagation();
    });

    popover.append(header, list, form);

    popoverEl = popover;
    popoverTitleEl = title;
    popoverListEl = list;
    newCategoryInput = input;
    newCategorySubmitBtn = addBtn;
    return popover;
  }

  function positionPopover(popover: HTMLDivElement): void {
    const anchor = classifyBtn;
    if (!anchor || typeof anchor.getBoundingClientRect !== "function") {
      return;
    }
    const rect = anchor.getBoundingClientRect();
    const width = 248;
    const viewportWidth = win.innerWidth || 1280;
    const viewportHeight = win.innerHeight || 720;
    const left = Math.max(8, Math.min(rect.left, viewportWidth - width - 8));
    const top = Math.min(rect.bottom + 6, Math.max(8, viewportHeight - 280));
    popover.style.left = `${Math.round(left)}px`;
    popover.style.top = `${Math.round(top)}px`;
  }

  function renderPopoverContents(
    scanned: ScannedChannel,
    state: TubeShelfState | null,
  ): void {
    const popover = ensurePopoverElements();
    popover.dataset.ytTheme = detectTheme();

    if (popoverTitleEl) {
      popoverTitleEl.textContent = t("inlinePopoverTitle", scanned.name);
    }

    if (popoverListEl) {
      const fragment = doc.createDocumentFragment();
      const categories = state ? getSortedCategories(state) : [];
      const record = getActiveChannelState(scanned, state);
      const assignedSet = new Set(record.categoryIds);

      if (categories.length === 0) {
        const empty = doc.createElement("p");
        empty.className = "ts-popover-empty";
        empty.textContent = t("inlinePopoverEmpty");
        fragment.appendChild(empty);
      } else {
        for (const category of categories) {
          const label = doc.createElement("label");
          label.className = "ts-popover-item";

          const checkbox = doc.createElement("input");
          checkbox.type = "checkbox";
          checkbox.className = "ts-popover-checkbox";
          checkbox.value = category.id;
          checkbox.checked = assignedSet.has(category.id);
          checkbox.disabled = isMutating;
          checkbox.addEventListener("change", () => {
            void handleToggleCategory(category.id, checkbox.checked);
          });

          const dot = doc.createElement("span");
          dot.className = "ts-category-dot";
          dot.style.backgroundColor = category.color;

          const nameSpan = doc.createElement("span");
          nameSpan.className = "ts-popover-item-name";
          nameSpan.textContent = category.name;

          label.append(checkbox, dot, nameSpan);
          fragment.appendChild(label);
        }
      }

      popoverListEl.replaceChildren(fragment);
    }

    const mountHost = doc.body ?? doc.documentElement;
    if (mountHost && popover.parentElement !== mountHost) {
      mountHost.appendChild(popover);
    }
    removeDuplicates(CLASSIFY_POPOVER_ID, popover);
    positionPopover(popover);
  }

  function openPopover(): void {
    if (!activeScanned) {
      return;
    }
    isPopoverOpen = true;
    if (classifyBtn) {
      classifyBtn.setAttribute("aria-expanded", "true");
    }
    renderPopoverContents(activeScanned, options.stateStore.getState());
  }

  function ensureControlsElements(): HTMLDivElement {
    if (controlsEl) {
      return controlsEl;
    }

    const container = doc.createElement("div");
    container.id = INLINE_CONTROLS_ID;
    container.className = "tubeshelf-root ts-inline-controls";

    const star = doc.createElement("button");
    star.type = "button";
    star.className = "ts-inline-pill ts-inline-star-btn";
    star.setAttribute("aria-pressed", "false");

    const starIcon = doc.createElement("span");
    starIcon.className = "ts-inline-star-icon";
    starIcon.appendChild(createStarIcon(15, false));
    star.appendChild(starIcon);

    star.addEventListener("click", (event) => {
      event.stopPropagation();
      void handleToggleFavorite();
    });

    const classify = doc.createElement("button");
    classify.type = "button";
    classify.className = "ts-inline-pill ts-inline-classify-btn";
    classify.setAttribute("aria-haspopup", "dialog");
    classify.setAttribute("aria-expanded", "false");

    const folderIcon = createFolderIcon(15);
    const classifyLabel = doc.createElement("span");
    classifyLabel.className = "ts-inline-classify-label";
    classifyLabel.textContent = t("inlineClassifyLabel");
    classify.append(folderIcon, classifyLabel);

    classify.addEventListener("click", (event) => {
      event.stopPropagation();
      if (isPopoverOpen) {
        closePopover(false);
      } else {
        openPopover();
      }
    });

    container.append(star, classify);

    controlsEl = container;
    starBtn = star;
    starIconWrap = starIcon;
    classifyBtn = classify;
    classifyLabelEl = classifyLabel;
    return container;
  }

  function updateControlsVisuals(
    scanned: ScannedChannel,
    state: TubeShelfState | null,
  ): void {
    if (
      !controlsEl ||
      !starBtn ||
      !starIconWrap ||
      !classifyBtn ||
      !classifyLabelEl
    ) {
      return;
    }
    controlsEl.dataset.ytTheme = detectTheme();
    controlsEl.dataset.channelId = scanned.id;

    const record = getActiveChannelState(scanned, state);
    const isFav = record.favorite;
    const assignedCount = record.categoryIds.length;

    starBtn.dataset.active = isFav ? "true" : "false";
    starBtn.setAttribute("aria-pressed", String(isFav));
    const favLabel = isFav ? t("inlineFavRemove") : t("inlineFavAdd");
    starBtn.title = favLabel;
    starBtn.setAttribute("aria-label", favLabel);
    starIconWrap.replaceChildren(createStarIcon(15, isFav));

    classifyBtn.dataset.active = assignedCount > 0 ? "true" : "false";
    classifyBtn.setAttribute("aria-expanded", String(isPopoverOpen));
    classifyLabelEl.textContent =
      assignedCount > 0
        ? t("inlineClassifyCountLabel", assignedCount)
        : t("inlineClassifyLabel");
    classifyBtn.title = t("inlineClassifyTitle");

    if (isPopoverOpen) {
      renderPopoverContents(scanned, state);
    }
  }

  function refresh(): void {
    const pageKind = classifyYouTubePage(win.location.pathname);
    if (pageKind === "other") {
      removeControlsAndPopover();
      return;
    }

    const state = options.stateStore.getState();
    const resolved =
      pageKind === "watch"
        ? resolveWatchPageChannel(doc, state, pageReader)
        : resolveBrowsePageChannel(
            doc,
            win.location.pathname,
            state,
            pageReader,
          );
    const anchor =
      pageKind === "watch"
        ? resolveWatchMountAnchor(doc)
        : resolveChannelMountAnchor(doc);

    if (!resolved || !anchor?.parentElement) {
      removeControlsAndPopover();
      return;
    }

    if (activeScanned && activeScanned.id !== resolved.id) {
      closePopover(false);
    }
    activeScanned = resolved;

    const container = ensureControlsElements();
    removeDuplicates(INLINE_CONTROLS_ID, container);

    const anchorParent = anchor.parentElement;
    if (
      container.parentElement !== anchorParent ||
      anchor.nextElementSibling !== container
    ) {
      anchorParent.insertBefore(container, anchor.nextSibling);
    }

    updateControlsVisuals(resolved, state);
  }

  const handleNavigateFinish = (): void => {
    refresh();
  };

  const handleDocumentClick = (event: Event): void => {
    if (!isPopoverOpen) {
      return;
    }
    const target = event.target;
    if (isOwnElement(target)) {
      return;
    }
    closePopover(false);
  };

  const handleDocumentKeydown = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && isPopoverOpen) {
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

    unsubscribeState = options.stateStore.subscribe(() => {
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
      if (controlsEl) {
        controlsEl.dataset.ytTheme = theme;
      }
      if (popoverEl) {
        popoverEl.dataset.ytTheme = theme;
      }
    });

    refresh();
  }

  function dispose(): void {
    started = false;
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
    removeControlsAndPopover();
    controlsEl = null;
    popoverEl = null;
  }

  return {
    start,
    refresh,
    dispose,
  };
}
