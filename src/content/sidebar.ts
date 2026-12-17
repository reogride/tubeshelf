import {
  buildChannelVideosUrl,
  buildKstTodaySummary,
  type ChannelRecord,
  getChannelsInCategory,
  getFavoriteChannels,
  getSortedCategories,
  getTrackedRssChannelIds,
  getUncategorizedChannels,
  type KstTodaySummary,
  parseRssTodayCache,
  type RssTodayCache,
  type TubeShelfState,
} from "../domain";
import {
  addLocalStorageChangeListener,
  type ContentStateStore,
  createLogger,
  isExtensionRuntimeAvailable,
  openManagerDashboard,
  RSS_CACHE_STORAGE_KEY,
  type RuntimeMessage,
  type RuntimeResponse,
  requestRuntime,
  type StorageChangedHandler,
  sendRuntimeMessage,
  t,
} from "../shared";
import {
  createAvatar,
  createChevronIcon,
  createFolderIcon,
  createStarIcon,
  createTodayBadge,
  detectYouTubeTheme,
  type TubeShelfTheme,
} from "../ui";
import {
  createYouTubeLifecycleHub,
  type YouTubeLifecycleHub,
} from "./page-lifecycle";
import {
  defaultYouTubePageReader,
  isElementActiveAndVisible,
  type YouTubePageReader,
} from "./youtube-dom";

export const SIDEBAR_ROOT_ID = "tubeshelf-sidebar-root";

const logger = createLogger("sidebar");

export interface SidebarControllerOptions {
  stateStore: ContentStateStore;
  doc?: Document;
  win?: Window;
  detectTheme?: () => TubeShelfTheme;
  sendMessage?: (message: RuntimeMessage) => Promise<RuntimeResponse>;
  fetchTodaySummary?: () => Promise<KstTodaySummary | null>;
  addStorageListener?: (listener: StorageChangedHandler) => void;
  removeStorageListener?: (listener: StorageChangedHandler) => void;
  mutationDebounceMs?: number;
  pageReader?: YouTubePageReader;
  lifecycleHub?: YouTubeLifecycleHub;
}

export interface SidebarController {
  start(): void;
  refresh(): void;
  dispose(): void;
}

function isSubscriptionsGuideSection(
  section: Element,
  pageReader: YouTubePageReader,
): boolean {
  if (
    section.querySelector(
      'a[href*="/feed/subscriptions"], a[href*="/feed/channels"]',
    )
  ) {
    return true;
  }

  if (pageReader.hasSubscriptionsGuideEndpoint(section)) {
    return true;
  }

  const titleEl = section.querySelector("#guide-section-title, h3, #title");
  const heading = titleEl?.textContent?.trim().toLowerCase() ?? "";
  return heading === "구독" || heading === "subscriptions";
}

function findGuideSectionsContainer(doc: Document): Element | null {
  const candidates = Array.from(
    doc.querySelectorAll("ytd-guide-renderer #sections"),
  );
  if (candidates.length === 0) {
    return null;
  }
  const visible = candidates.find((el) => isElementActiveAndVisible(el));
  return visible ?? candidates[0] ?? null;
}

function findSubscriptionsAnchor(
  sectionsContainer: Element,
  pageReader: YouTubePageReader,
): Element | null {
  const children = Array.from(sectionsContainer.children).filter(
    (child) => child.id !== SIDEBAR_ROOT_ID,
  );
  const byMatch = children.find((child) =>
    isSubscriptionsGuideSection(child, pageReader),
  );
  if (byMatch) {
    return byMatch;
  }

  const guideSections = children.filter(
    (child) => child.tagName.toLowerCase() === "ytd-guide-section-renderer",
  );
  return guideSections[1] ?? guideSections[0] ?? children[0] ?? null;
}

function buildSidebarChannelLink(
  doc: Document,
  channel: ChannelRecord,
  options: {
    avatarSize: number;
    nested?: boolean;
    showStar?: boolean;
    todayCount?: number;
  },
): HTMLAnchorElement {
  const link = doc.createElement("a");
  link.className = options.nested
    ? "ts-sidebar-channel-link ts-sidebar-channel-link--nested"
    : "ts-sidebar-channel-link";
  link.href = buildChannelVideosUrl(channel);
  link.title = channel.name;

  const avatar = createAvatar({
    name: channel.name,
    avatarUrl: channel.avatarUrl,
    size: options.avatarSize,
  });

  const nameEl = doc.createElement("span");
  nameEl.className = "ts-sidebar-channel-name";
  nameEl.textContent = channel.name;

  link.append(avatar, nameEl);

  if (options.todayCount !== undefined && options.todayCount > 0) {
    link.appendChild(createTodayBadge({ count: options.todayCount }));
  }

  if (options.showStar) {
    const starWrap = doc.createElement("span");
    starWrap.className = "ts-sidebar-channel-star";
    starWrap.setAttribute("aria-hidden", "true");
    starWrap.appendChild(createStarIcon(12, true));
    link.appendChild(starWrap);
  }

  return link;
}

async function defaultFetchTodaySummary(): Promise<KstTodaySummary | null> {
  if (!isExtensionRuntimeAvailable()) {
    return null;
  }
  const result = await requestRuntime(
    { type: "TUBESHELF_GET_TODAY_RSS" },
    "errFetchTodayRss",
  );
  return result.ok ? result.data.summary : null;
}

/**
 * Creates the YouTube left-sidebar integration controller.
 */
export function createSidebarController(
  options: SidebarControllerOptions,
): SidebarController {
  const doc = options.doc ?? document;
  const win = options.win ?? window;
  const detectTheme = options.detectTheme ?? (() => detectYouTubeTheme(doc));
  const pageReader = options.pageReader ?? defaultYouTubePageReader;
  const sendMessage = options.sendMessage ?? sendRuntimeMessage;
  const fetchTodaySummary =
    options.fetchTodaySummary ?? defaultFetchTodaySummary;
  const customAddStorageListener = options.addStorageListener;
  const customRemoveStorageListener = options.removeStorageListener;
  let unsubscribeDefaultStorage: (() => void) | null = null;
  const debounceMs = options.mutationDebounceMs ?? 80;

  const expandedCategoryIds = new Set<string>();
  let rootEl: HTMLElement | null = null;
  let todaySummary: KstTodaySummary | null = null;
  let latestRssCache: RssTodayCache | null = null;
  let lastSummaryFingerprint: string | null = null;
  let summaryRequestSeq = 0;
  let unsubscribeState: (() => void) | null = null;
  let storageListenerAttached = false;
  let ownedLifecycleHub: YouTubeLifecycleHub | null = null;
  let unsubscribeDomMutation: (() => void) | null = null;
  let unsubscribeThemeChange: (() => void) | null = null;
  let unsubscribeNavigate: (() => void) | null = null;
  let started = false;

  function removeDuplicateRoots(keep: Element | null): void {
    const existing = doc.querySelectorAll(`#${SIDEBAR_ROOT_ID}`);
    for (const node of existing) {
      if (node !== keep) {
        node.remove();
      }
    }
  }

  function ensureRootElement(): HTMLElement {
    if (!rootEl) {
      rootEl = doc.createElement("aside");
      rootEl.id = SIDEBAR_ROOT_ID;
      rootEl.className = "tubeshelf-root ts-sidebar";
      rootEl.dataset.tubeshelfSidebar = "true";
      rootEl.setAttribute("aria-label", t("sidebarAria"));
    }
    return rootEl;
  }

  function ensureMounted(): HTMLElement | null {
    const sections = findGuideSectionsContainer(doc);
    if (!sections) {
      return null;
    }

    const sidebarRoot = ensureRootElement();
    removeDuplicateRoots(sidebarRoot);

    const anchor = findSubscriptionsAnchor(sections, pageReader);
    const alreadyPlaced =
      sidebarRoot.parentElement === sections &&
      (anchor ? sidebarRoot.nextElementSibling === anchor : true);

    if (!alreadyPlaced) {
      if (anchor && anchor.parentElement === sections) {
        sections.insertBefore(sidebarRoot, anchor);
      } else {
        sections.prepend(sidebarRoot);
      }
    }

    sidebarRoot.dataset.ytTheme = detectTheme();
    return sidebarRoot;
  }

  function renderEmptyHint(text: string): HTMLParagraphElement {
    const p = doc.createElement("p");
    p.className = "ts-sidebar-empty";
    p.textContent = text;
    return p;
  }

  function renderContents(
    sidebarRoot: HTMLElement,
    state: TubeShelfState | null,
  ): void {
    sidebarRoot.dataset.ytTheme = detectTheme();
    const fragment = doc.createDocumentFragment();

    if (!state) {
      const loading = doc.createElement("div");
      loading.className = "ts-sidebar-section";
      loading.appendChild(renderEmptyHint(t("sidebarLoading")));
      fragment.appendChild(loading);
      sidebarRoot.replaceChildren(fragment);
      return;
    }

    // 1. Favorites section
    const favorites = getFavoriteChannels(state);
    const favSection = doc.createElement("section");
    favSection.className = "ts-sidebar-section";

    const favHeader = doc.createElement("div");
    favHeader.className = "ts-sidebar-heading";

    const favTitleWrap = doc.createElement("span");
    favTitleWrap.className = "ts-sidebar-heading-title";
    const favIcon = doc.createElement("span");
    favIcon.className = "ts-sidebar-star-accent";
    favIcon.appendChild(createStarIcon(14, true));
    const favLabel = doc.createElement("span");
    favLabel.textContent = t("sidebarFavoritesHeading");
    favTitleWrap.append(favIcon, favLabel);

    const favCount = doc.createElement("span");
    favCount.className = "ts-sidebar-count";
    favCount.textContent = String(favorites.length);

    favHeader.append(favTitleWrap, favCount);
    favSection.appendChild(favHeader);

    if (favorites.length === 0) {
      favSection.appendChild(renderEmptyHint(t("sidebarFavoritesEmpty")));
    } else {
      const favList = doc.createElement("div");
      favList.className = "ts-sidebar-list";
      for (const channel of favorites) {
        favList.appendChild(
          buildSidebarChannelLink(doc, channel, {
            avatarSize: 24,
            showStar: true,
            todayCount: todaySummary?.channelCounts[channel.id] ?? 0,
          }),
        );
      }
      favSection.appendChild(favList);
    }

    // 2. Collapsible categories section
    const categories = getSortedCategories(state);
    const catSection = doc.createElement("section");
    catSection.className = "ts-sidebar-section";

    const catHeader = doc.createElement("div");
    catHeader.className = "ts-sidebar-heading";

    const catTitleWrap = doc.createElement("span");
    catTitleWrap.className = "ts-sidebar-heading-title";
    catTitleWrap.append(
      createFolderIcon(14),
      doc.createTextNode(t("sidebarCategoriesHeading")),
    );

    const catCount = doc.createElement("span");
    catCount.className = "ts-sidebar-count";
    catCount.textContent = String(categories.length);

    catHeader.append(catTitleWrap, catCount);
    catSection.appendChild(catHeader);

    if (categories.length === 0) {
      catSection.appendChild(renderEmptyHint(t("sidebarCategoriesEmpty")));
    } else {
      const catGroup = doc.createElement("div");
      catGroup.className = "ts-sidebar-list";

      for (const category of categories) {
        const isExpanded = expandedCategoryIds.has(category.id);
        const channelsInCat = getChannelsInCategory(state, category.id);

        const folderWrap = doc.createElement("div");
        folderWrap.className = "ts-sidebar-folder";

        const toggleBtn = doc.createElement("button");
        toggleBtn.type = "button";
        toggleBtn.className = "ts-sidebar-cat-btn";
        toggleBtn.dataset.categoryId = category.id;
        toggleBtn.setAttribute("aria-expanded", String(isExpanded));

        const chevron = createChevronIcon(14, isExpanded ? "down" : "right");
        const dot = doc.createElement("span");
        dot.className = "ts-category-dot";
        dot.style.backgroundColor = category.color;

        const catNameEl = doc.createElement("span");
        catNameEl.className = "ts-sidebar-cat-name";
        catNameEl.textContent = category.name;

        const catTodayCount = todaySummary?.categoryCounts[category.id] ?? 0;

        const folderCount = doc.createElement("span");
        folderCount.className = "ts-sidebar-count";
        folderCount.textContent = String(channelsInCat.length);

        toggleBtn.append(chevron, dot, catNameEl);
        if (catTodayCount > 0) {
          toggleBtn.appendChild(createTodayBadge({ count: catTodayCount }));
        }
        toggleBtn.appendChild(folderCount);
        toggleBtn.addEventListener("click", () => {
          if (expandedCategoryIds.has(category.id)) {
            expandedCategoryIds.delete(category.id);
          } else {
            expandedCategoryIds.add(category.id);
          }
          refresh();
        });

        folderWrap.appendChild(toggleBtn);

        if (isExpanded) {
          const catList = doc.createElement("div");
          catList.className = "ts-sidebar-cat-list";
          if (channelsInCat.length === 0) {
            catList.appendChild(renderEmptyHint(t("sidebarEmptyChannelList")));
          } else {
            for (const channel of channelsInCat) {
              catList.appendChild(
                buildSidebarChannelLink(doc, channel, {
                  avatarSize: 22,
                  nested: true,
                  todayCount: todaySummary?.channelCounts[channel.id] ?? 0,
                }),
              );
            }
          }
          folderWrap.appendChild(catList);
        }

        catGroup.appendChild(folderWrap);
      }

      catSection.appendChild(catGroup);
    }

    // 3. Uncategorized footer link -> Manager dashboard uncat view
    const uncatCount = getUncategorizedChannels(state).length;
    const uncatBtn = doc.createElement("button");
    uncatBtn.type = "button";
    uncatBtn.className = "ts-sidebar-uncat-btn";
    uncatBtn.title = t("sidebarUncatTitle");

    const uncatLabel = doc.createElement("span");
    uncatLabel.textContent = t("sidebarUncatLabel");
    const uncatBadge = doc.createElement("span");
    uncatBadge.className = "ts-sidebar-count";
    uncatBadge.textContent = String(uncatCount);

    uncatBtn.append(uncatLabel, uncatBadge);
    uncatBtn.addEventListener("click", () => {
      void openManagerDashboard("uncat", sendMessage).then((result) => {
        if (!result.ok) {
          void logger.warn("Failed to open uncategorized manager view", {
            error: result.error,
          });
        }
      });
    });

    fragment.append(favSection, catSection, uncatBtn);
    sidebarRoot.replaceChildren(fragment);
  }

  function refresh(): void {
    const sidebarRoot = ensureMounted();
    if (!sidebarRoot) {
      return;
    }
    renderContents(sidebarRoot, options.stateStore.getState());
  }

  const handleNavigateFinish = (): void => {
    refresh();
  };

  async function loadTodaySummary(): Promise<void> {
    const seq = ++summaryRequestSeq;
    try {
      const summary = await fetchTodaySummary();
      if (!started || seq !== summaryRequestSeq || !summary) {
        return;
      }
      todaySummary = summary;
      refresh();
    } catch (error) {
      await logger.warn("Failed to load KST today RSS summary in sidebar", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const handleStorageChange: StorageChangedHandler = (changes, areaName) => {
    if (areaName !== "local") {
      return;
    }
    const entry = changes[RSS_CACHE_STORAGE_KEY];
    if (!entry || entry.newValue === undefined) {
      return;
    }
    latestRssCache = parseRssTodayCache(entry.newValue);
    const currentState = options.stateStore.getState();
    if (currentState) {
      todaySummary = buildKstTodaySummary(currentState, latestRssCache, {
        excludeShorts: currentState.preferences.excludeShortsByDefault,
      });
      refresh();
    }
  };

  function start(): void {
    if (started) {
      refresh();
      return;
    }
    started = true;

    if (!storageListenerAttached) {
      storageListenerAttached = true;
      if (customAddStorageListener) {
        customAddStorageListener(handleStorageChange);
      } else {
        unsubscribeDefaultStorage =
          addLocalStorageChangeListener(handleStorageChange);
      }
    }

    unsubscribeState = options.stateStore.subscribe((state) => {
      const fingerprint = `${getTrackedRssChannelIds(state).join(",")}|${state.preferences.excludeShortsByDefault}`;
      if (latestRssCache) {
        todaySummary = buildKstTodaySummary(state, latestRssCache, {
          excludeShorts: state.preferences.excludeShortsByDefault,
        });
      }
      refresh();
      if (fingerprint !== lastSummaryFingerprint) {
        lastSummaryFingerprint = fingerprint;
        void loadTodaySummary();
      }
    });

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
      if (rootEl) {
        rootEl.dataset.ytTheme = theme;
      }
    });

    refresh();
  }

  function dispose(): void {
    started = false;
    summaryRequestSeq += 1;
    if (storageListenerAttached) {
      storageListenerAttached = false;
      if (customRemoveStorageListener) {
        customRemoveStorageListener(handleStorageChange);
      }
      unsubscribeDefaultStorage?.();
      unsubscribeDefaultStorage = null;
    }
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
    rootEl?.remove();
    rootEl = null;
  }

  return {
    start,
    refresh,
    dispose,
  };
}
