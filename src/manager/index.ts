import {
  areAllIdsSelected,
  buildChannelVideosUrl,
  CATEGORY_COLORS,
  type CategoryRecord,
  type ChannelRecord,
  filterChannelsByQuery,
  getChannelsInCategory,
  getFavoriteChannels,
  getSortedCategories,
  getUncategorizedChannels,
  pruneSelectionSet,
  type TubeShelfState,
  toggleAllVisibleSelection,
} from "../domain";
import {
  type BulkCategoryAssignMode,
  createLogger,
  createTubeShelfStateStore,
  formatSyncTriggerNotice,
  getUiLanguage,
  type Logger,
  type RuntimeTransport,
  requestRuntime,
  sendRuntimeMessage,
  type TubeShelfStateStore,
  t,
} from "../shared";
import {
  createAvatar,
  createBellIcon,
  createCategoryPill,
  createCheckSquareIcon,
  createColorSwatches,
  createExternalLinkIcon,
  createPlusIcon,
  createRefreshIcon,
  createSearchInput,
  createSettingsIcon,
  createStarButton,
  createToastController,
  type SearchInputHandle,
  type ToastController,
  type TubeShelfTheme,
} from "../ui";
import {
  createManagerSettingsView,
  type SettingsSyncRunResult,
  triggerFileDownload,
} from "./settings-view";

const MANAGER_PAGE_SIZE = 120;

export type ManagerView =
  | { kind: "all" }
  | { kind: "uncat" }
  | { kind: "fav" }
  | { kind: "settings" }
  | { kind: "category"; categoryId: string };

export interface ManagerControllerOptions {
  root?: HTMLElement;
  doc?: Document;
  win?: Window;
  transport?: RuntimeTransport;
  stateStore?: TubeShelfStateStore;
  toast?: ToastController;
  logger?: Logger;
  downloadFile?: (content: string, mimeType: string, filename: string) => void;
  now?: () => Date;
  initialView?: ManagerView;
}

export interface ManagerController {
  start(): Promise<void>;
  dispose(): void;
}

interface ManagerUiState {
  state: TubeShelfState | null;
  activeView: ManagerView;
  query: string;
  newCategoryColor: string;
  selectedChannelIds: Set<string>;
  pageLimit: number;
  bulkCategoryId: string;
}

interface ManagerElements {
  syncButton: HTMLButtonElement;
  settingsHeaderButton: HTMLButtonElement;
  navAllButton: HTMLButtonElement;
  navAllCount: HTMLSpanElement;
  navUncatButton: HTMLButtonElement;
  navUncatCount: HTMLSpanElement;
  navFavButton: HTMLButtonElement;
  navFavCount: HTMLSpanElement;
  navSettingsButton: HTMLButtonElement;
  categoryList: HTMLDivElement;
  newCatInput: HTMLInputElement;
  newCatSubmit: HTMLButtonElement;
  viewTitle: HTMLHeadingElement;
  viewCount: HTMLSpanElement;
  toolbarControls: HTMLDivElement;
  searchInput: SearchInputHandle;
  selectAllButton: HTMLButtonElement;
  selectAllLabel: Text;
  mainContainer: HTMLElement;
  bulkBar: HTMLDivElement;
  bulkSummary: HTMLSpanElement;
  bulkCategorySelect: HTMLSelectElement;
  bulkAddCatButton: HTMLButtonElement;
  bulkRemoveCatButton: HTMLButtonElement;
  bulkFavAddButton: HTMLButtonElement;
  bulkFavRemoveButton: HTMLButtonElement;
  bulkClearButton: HTMLButtonElement;
}

function detectDashboardTheme(win: Window): TubeShelfTheme {
  if (
    typeof win.matchMedia === "function" &&
    win.matchMedia("(prefers-color-scheme: light)").matches
  ) {
    return "light";
  }
  return "dark";
}

function getInitialManagerView(win: Window): ManagerView {
  const search = win.location?.search ?? "";
  const param = new URLSearchParams(search).get("view");
  if (param === "uncat") {
    return { kind: "uncat" };
  }
  if (param === "fav") {
    return { kind: "fav" };
  }
  if (param === "settings") {
    return { kind: "settings" };
  }
  return { kind: "all" };
}

function syncManagerUrl(win: Window, view: ManagerView): void {
  if (typeof win.history?.replaceState !== "function") {
    return;
  }
  const query =
    view.kind === "uncat" || view.kind === "fav" || view.kind === "settings"
      ? `?view=${view.kind}`
      : "";
  try {
    win.history.replaceState(
      null,
      "",
      `${win.location?.pathname ?? ""}${query}`,
    );
  } catch {
    // Ignore history API errors in restricted or synthetic test environments.
  }
}

function buildNavItem(
  doc: Document,
  label: string,
): {
  button: HTMLButtonElement;
  countEl: HTMLSpanElement;
} {
  const button = doc.createElement("button");
  button.type = "button";
  button.className = "ts-mgr-nav-item";

  const textSpan = doc.createElement("span");
  textSpan.textContent = label;

  const countEl = doc.createElement("span");
  countEl.className = "ts-mgr-nav-count";
  countEl.textContent = "0";

  button.append(textSpan, countEl);
  return { button, countEl };
}

function getScopedChannels(
  state: TubeShelfState,
  view: ManagerView,
): ChannelRecord[] {
  switch (view.kind) {
    case "all":
      return state.channels;
    case "uncat":
      return getUncategorizedChannels(state);
    case "fav":
      return getFavoriteChannels(state);
    case "settings":
      return [];
    case "category":
      return getChannelsInCategory(state, view.categoryId);
  }
}

function getViewHeading(
  view: ManagerView,
  sortedCategories: readonly CategoryRecord[],
): string {
  switch (view.kind) {
    case "all":
      return t("managerViewAll");
    case "uncat":
      return t("managerViewUncat");
    case "fav":
      return t("managerViewFav");
    case "settings":
      return t("popupSettingsTitle");
    case "category": {
      const matched = sortedCategories.find(
        (cat) => cat.id === view.categoryId,
      );
      return matched ? matched.name : t("managerViewFallbackCat");
    }
  }
}

/**
 * Creates the full-page subscription manager controller with injectable DOM and runtime ports.
 */
export function createManagerController(
  options?: ManagerControllerOptions,
): ManagerController {
  const doc = options?.doc ?? document;
  const win = options?.win ?? window;
  const transport = options?.transport ?? sendRuntimeMessage;
  const logger = options?.logger ?? createLogger("manager");
  const downloadFile =
    options?.downloadFile ??
    ((content: string, mimeType: string, filename: string) => {
      triggerFileDownload(doc, win, content, mimeType, filename);
    });
  const getNow = options?.now ?? (() => new Date());
  const ownsStateStore = !options?.stateStore;
  const stateStore =
    options?.stateStore ?? createTubeShelfStateStore({ transport });
  const ownsToast = !options?.toast;
  const toast =
    options?.toast ??
    createToastController({
      detectTheme: () => detectDashboardTheme(win),
    });

  let unsubscribe: (() => void) | null = null;
  let initialized = false;

  async function start(): Promise<void> {
    if (initialized) {
      return;
    }
    doc.documentElement.lang = getUiLanguage();
    doc.title = t("managerDocumentTitle");

    const root = options?.root ?? doc.getElementById("app");
    if (!root) {
      return;
    }
    initialized = true;

    const uiState: ManagerUiState = {
      state: null,
      activeView: options?.initialView ?? getInitialManagerView(win),
      query: "",
      newCategoryColor: CATEGORY_COLORS[0],
      selectedChannelIds: new Set(),
      pageLimit: MANAGER_PAGE_SIZE,
      bulkCategoryId: "",
    };

    // Build static 2-column shell
    const sidebar = doc.createElement("aside");
    sidebar.className = "ts-mgr-sidebar";

    const brandRow = doc.createElement("div");
    brandRow.className = "ts-mgr-brand-row";

    const brand = doc.createElement("div");
    brand.className = "ts-mgr-brand";

    const brandIcon = doc.createElement("img");
    brandIcon.className = "ts-mgr-brand-icon";
    brandIcon.src = "../icons/tubeshelf.svg";
    brandIcon.width = 24;
    brandIcon.height = 24;
    brandIcon.alt = "";

    const brandTitle = doc.createElement("h1");
    brandTitle.className = "ts-mgr-brand-title";
    brandTitle.textContent = t("brandName");

    brand.append(brandIcon, brandTitle);

    const brandActions = doc.createElement("div");
    brandActions.className = "ts-mgr-brand-actions";

    const syncButton = doc.createElement("button");
    syncButton.type = "button";
    syncButton.className = "ts-btn";
    syncButton.append(
      createRefreshIcon(14),
      doc.createTextNode(t("popupSyncButton")),
    );

    const settingsHeaderButton = doc.createElement("button");
    settingsHeaderButton.type = "button";
    settingsHeaderButton.className = "ts-mgr-header-btn";
    settingsHeaderButton.title = t("popupSettingsTitle");
    settingsHeaderButton.setAttribute("aria-label", t("popupSettingsTitle"));
    settingsHeaderButton.appendChild(createSettingsIcon(15));

    brandActions.append(syncButton, settingsHeaderButton);
    brandRow.append(brand, brandActions);

    // Views section
    const viewsSection = doc.createElement("div");
    viewsSection.className = "ts-mgr-section";

    const viewsTitle = doc.createElement("h2");
    viewsTitle.className = "ts-mgr-section-title";
    viewsTitle.textContent = t("managerViewsHeading");

    const nav = doc.createElement("nav");
    nav.className = "ts-mgr-nav";
    nav.setAttribute("aria-label", t("managerViewsHeading"));

    const navAll = buildNavItem(doc, t("managerViewAll"));
    const navUncat = buildNavItem(doc, t("managerViewUncat"));
    const navFav = buildNavItem(doc, t("managerViewFav"));

    const navSettingsButton = doc.createElement("button");
    navSettingsButton.type = "button";
    navSettingsButton.className = "ts-mgr-nav-item";

    const navSettingsMain = doc.createElement("span");
    navSettingsMain.className = "ts-mgr-nav-item-main";
    const navSettingsLabel = doc.createElement("span");
    navSettingsLabel.textContent = t("popupSettingsTitle");
    navSettingsMain.append(createSettingsIcon(14), navSettingsLabel);
    navSettingsButton.appendChild(navSettingsMain);

    nav.append(
      navAll.button,
      navUncat.button,
      navFav.button,
      navSettingsButton,
    );
    viewsSection.append(viewsTitle, nav);

    // Categories section
    const catsSection = doc.createElement("div");
    catsSection.className = "ts-mgr-section";

    const catsTitle = doc.createElement("h2");
    catsTitle.className = "ts-mgr-section-title";
    catsTitle.textContent = t("sidebarCategoriesHeading");

    const categoryList = doc.createElement("div");
    categoryList.className = "ts-mgr-nav";

    // New category creation form
    const createBox = doc.createElement("div");
    createBox.className = "ts-mgr-create-box";

    const createRow = doc.createElement("div");
    createRow.className = "ts-mgr-create-row";

    const newCatInput = doc.createElement("input");
    newCatInput.type = "text";
    newCatInput.className = "ts-input";
    newCatInput.placeholder = t("commonNewCategoryPlaceholder");
    newCatInput.setAttribute("aria-label", t("commonNewCategoryAria"));

    const newCatSubmit = doc.createElement("button");
    newCatSubmit.type = "button";
    newCatSubmit.className = "ts-btn ts-btn-primary";
    newCatSubmit.append(createPlusIcon(14), doc.createTextNode(t("commonAdd")));

    createRow.append(newCatInput, newCatSubmit);

    const colorSwatches = createColorSwatches({
      selectedColor: uiState.newCategoryColor,
      onSelect: (color) => {
        uiState.newCategoryColor = color;
      },
    });

    createBox.append(createRow, colorSwatches);
    catsSection.append(catsTitle, categoryList, createBox);

    sidebar.append(brandRow, viewsSection, catsSection);

    // Workspace
    const workspace = doc.createElement("div");
    workspace.className = "ts-mgr-workspace";

    const topbar = doc.createElement("header");
    topbar.className = "ts-mgr-topbar";

    const headingGroup = doc.createElement("div");
    headingGroup.className = "ts-mgr-heading-group";

    const viewTitle = doc.createElement("h2");
    viewTitle.className = "ts-mgr-view-title";
    viewTitle.textContent = t("managerViewAll");

    const viewCount = doc.createElement("span");
    viewCount.className = "ts-mgr-view-count";
    viewCount.textContent = t("commonCountItems", 0);

    headingGroup.append(viewTitle, viewCount);

    const toolbarControls = doc.createElement("div");
    toolbarControls.className = "ts-mgr-toolbar-controls";

    const searchWrap = doc.createElement("div");
    searchWrap.className = "ts-mgr-search-wrap";

    const searchInput = createSearchInput({
      placeholder: t("commonChannelSearchPlaceholder"),
      onInput: (value) => {
        uiState.query = value;
        uiState.pageLimit = MANAGER_PAGE_SIZE;
        renderWorkspace();
      },
    });
    searchWrap.appendChild(searchInput.element);

    const selectAllButton = doc.createElement("button");
    selectAllButton.type = "button";
    selectAllButton.className = "ts-btn";
    const selectAllLabel = doc.createTextNode(
      t("managerSelectAllVisibleCount", 0),
    );
    selectAllButton.append(createCheckSquareIcon(14), selectAllLabel);

    toolbarControls.append(searchWrap, selectAllButton);
    topbar.append(headingGroup, toolbarControls);

    const mainContainer = doc.createElement("main");
    mainContainer.className = "ts-mgr-main";

    // Sticky bottom bulk action bar
    const bulkBar = doc.createElement("div");
    bulkBar.className = "ts-mgr-bulk-bar";
    bulkBar.hidden = true;

    const bulkSummary = doc.createElement("span");
    bulkSummary.className = "ts-mgr-bulk-summary";
    bulkSummary.textContent = t("commonSelectedCount", 0);

    const bulkActions = doc.createElement("div");
    bulkActions.className = "ts-mgr-bulk-actions";

    const bulkCategorySelect = doc.createElement("select");
    bulkCategorySelect.className = "ts-select";
    bulkCategorySelect.setAttribute("aria-label", t("managerBulkTargetAria"));

    const bulkAddCatButton = doc.createElement("button");
    bulkAddCatButton.type = "button";
    bulkAddCatButton.className = "ts-btn ts-btn-primary";
    bulkAddCatButton.textContent = t("managerBulkAddCategory");

    const bulkRemoveCatButton = doc.createElement("button");
    bulkRemoveCatButton.type = "button";
    bulkRemoveCatButton.className = "ts-btn";
    bulkRemoveCatButton.textContent = t("managerBulkRemoveCategory");

    const bulkFavAddButton = doc.createElement("button");
    bulkFavAddButton.type = "button";
    bulkFavAddButton.className = "ts-btn";
    bulkFavAddButton.textContent = t("managerBulkAddFav");

    const bulkFavRemoveButton = doc.createElement("button");
    bulkFavRemoveButton.type = "button";
    bulkFavRemoveButton.className = "ts-btn";
    bulkFavRemoveButton.textContent = t("managerBulkRemoveFav");

    const bulkClearButton = doc.createElement("button");
    bulkClearButton.type = "button";
    bulkClearButton.className = "ts-btn";
    bulkClearButton.textContent = t("commonClearSelection");

    bulkActions.append(
      bulkCategorySelect,
      bulkAddCatButton,
      bulkRemoveCatButton,
      bulkFavAddButton,
      bulkFavRemoveButton,
      bulkClearButton,
    );
    bulkBar.append(bulkSummary, bulkActions);

    workspace.append(topbar, mainContainer, bulkBar);
    root.replaceChildren(sidebar, workspace);

    const el: ManagerElements = {
      syncButton,
      settingsHeaderButton,
      navAllButton: navAll.button,
      navAllCount: navAll.countEl,
      navUncatButton: navUncat.button,
      navUncatCount: navUncat.countEl,
      navFavButton: navFav.button,
      navFavCount: navFav.countEl,
      navSettingsButton,
      categoryList,
      newCatInput,
      newCatSubmit,
      viewTitle,
      viewCount,
      toolbarControls,
      searchInput,
      selectAllButton,
      selectAllLabel,
      mainContainer,
      bulkBar,
      bulkSummary,
      bulkCategorySelect,
      bulkAddCatButton,
      bulkRemoveCatButton,
      bulkFavAddButton,
      bulkFavRemoveButton,
      bulkClearButton,
    };

    const settingsView = createManagerSettingsView({
      doc,
      transport,
      stateStore,
      toast,
      logger,
      downloadFile,
      now: getNow,
      onRunSync: () => runSync(),
    });

    let visibleChannelIds: string[] = [];
    const cardByChannelId = new Map<
      string,
      { card: HTMLElement; checkbox: HTMLInputElement }
    >();

    function syncSelectionBarAndToggle(): void {
      if (uiState.activeView.kind === "settings") {
        el.bulkBar.hidden = true;
        return;
      }

      const selectedCount = uiState.selectedChannelIds.size;
      el.bulkBar.hidden = selectedCount === 0;
      el.bulkSummary.textContent = t("commonSelectedCount", selectedCount);

      const hasCategories = uiState.bulkCategoryId.length > 0;
      el.bulkAddCatButton.disabled = selectedCount === 0 || !hasCategories;
      el.bulkRemoveCatButton.disabled = selectedCount === 0 || !hasCategories;
      el.bulkFavAddButton.disabled = selectedCount === 0;
      el.bulkFavRemoveButton.disabled = selectedCount === 0;

      const allVisibleSelected = areAllIdsSelected(
        uiState.selectedChannelIds,
        visibleChannelIds,
      );
      el.selectAllButton.disabled = visibleChannelIds.length === 0;
      el.selectAllLabel.textContent = allVisibleSelected
        ? t("commonClearSelection")
        : t("managerSelectAllVisibleCount", visibleChannelIds.length);
    }

    function renderSidebar(): void {
      const isSettingsActive = uiState.activeView.kind === "settings";
      el.settingsHeaderButton.setAttribute(
        "aria-current",
        isSettingsActive ? "page" : "false",
      );
      el.navSettingsButton.setAttribute(
        "aria-current",
        isSettingsActive ? "page" : "false",
      );

      const state = uiState.state;
      if (!state) return;

      const sortedCategories = getSortedCategories(state);
      el.navAllCount.textContent = String(state.channels.length);
      el.navUncatCount.textContent = String(
        getUncategorizedChannels(state).length,
      );
      el.navFavCount.textContent = String(getFavoriteChannels(state).length);

      el.navAllButton.setAttribute(
        "aria-current",
        uiState.activeView.kind === "all" ? "page" : "false",
      );
      el.navUncatButton.setAttribute(
        "aria-current",
        uiState.activeView.kind === "uncat" ? "page" : "false",
      );
      el.navFavButton.setAttribute(
        "aria-current",
        uiState.activeView.kind === "fav" ? "page" : "false",
      );

      el.categoryList.replaceChildren();
      for (const cat of sortedCategories) {
        const row = doc.createElement("div");
        row.className = "ts-mgr-cat-row";

        const isActive =
          uiState.activeView.kind === "category" &&
          uiState.activeView.categoryId === cat.id;

        const catBtn = doc.createElement("button");
        catBtn.type = "button";
        catBtn.className = "ts-mgr-cat-btn";
        catBtn.setAttribute("aria-current", isActive ? "page" : "false");

        const mainWrap = doc.createElement("span");
        mainWrap.className = "ts-mgr-cat-main";

        const dot = doc.createElement("span");
        dot.className = "ts-mgr-cat-dot";
        dot.style.backgroundColor = cat.color;

        const nameEl = doc.createElement("span");
        nameEl.className = "ts-mgr-cat-name";
        nameEl.textContent = cat.name;

        mainWrap.append(dot, nameEl);

        const countEl = doc.createElement("span");
        countEl.className = "ts-mgr-nav-count";
        countEl.textContent = String(
          getChannelsInCategory(state, cat.id).length,
        );

        catBtn.append(mainWrap, countEl);
        catBtn.addEventListener("click", () => {
          uiState.activeView = { kind: "category", categoryId: cat.id };
          uiState.pageLimit = MANAGER_PAGE_SIZE;
          syncManagerUrl(win, uiState.activeView);
          renderAll();
        });

        const bellBtn = doc.createElement("button");
        bellBtn.type = "button";
        bellBtn.className = "ts-icon-btn ts-mgr-bell-btn";
        bellBtn.setAttribute(
          "aria-pressed",
          cat.trackRssToday ? "true" : "false",
        );
        bellBtn.title = cat.trackRssToday
          ? t("rssTrackOnTitle")
          : t("rssTrackOffTitle");
        bellBtn.setAttribute(
          "aria-label",
          cat.trackRssToday
            ? t("rssTrackOnAria", cat.name)
            : t("rssTrackOffAria", cat.name),
        );
        bellBtn.appendChild(createBellIcon(14, cat.trackRssToday));
        bellBtn.addEventListener("click", () => {
          void handleToggleCategoryRss(cat);
        });

        row.append(catBtn, bellBtn);
        el.categoryList.appendChild(row);
      }

      // Update bulk category selector
      el.bulkCategorySelect.replaceChildren();
      if (sortedCategories.length === 0) {
        const emptyOpt = doc.createElement("option");
        emptyOpt.value = "";
        emptyOpt.textContent = t("commonNoCategories");
        el.bulkCategorySelect.appendChild(emptyOpt);
        el.bulkCategorySelect.disabled = true;
      } else {
        el.bulkCategorySelect.disabled = false;
        for (const cat of sortedCategories) {
          const opt = doc.createElement("option");
          opt.value = cat.id;
          opt.textContent = cat.name;
          opt.selected = cat.id === uiState.bulkCategoryId;
          el.bulkCategorySelect.appendChild(opt);
        }
      }
    }

    function renderWorkspace(): void {
      if (uiState.activeView.kind === "settings") {
        el.viewTitle.textContent = t("popupSettingsTitle");
        el.viewCount.textContent = "";
        el.viewCount.hidden = true;
        el.toolbarControls.hidden = true;
        el.bulkBar.hidden = true;
        visibleChannelIds = [];
        cardByChannelId.clear();
        if (settingsView.element.parentElement !== el.mainContainer) {
          settingsView.clearStatus();
          el.mainContainer.replaceChildren(settingsView.element);
          void settingsView.refreshLogUsage();
        }
        return;
      }

      el.viewCount.hidden = false;
      el.toolbarControls.hidden = false;
      el.mainContainer.replaceChildren();
      cardByChannelId.clear();

      const state = uiState.state;
      if (!state) {
        visibleChannelIds = [];
        const loading = doc.createElement("div");
        loading.className = "ts-mgr-empty";
        loading.textContent = t("commonLoadingData");
        el.mainContainer.appendChild(loading);
        syncSelectionBarAndToggle();
        return;
      }

      const sortedCategories = getSortedCategories(state);
      const categoryById = new Map<string, CategoryRecord>();
      for (const cat of sortedCategories) {
        categoryById.set(cat.id, cat);
      }

      const scoped = getScopedChannels(state, uiState.activeView);
      const filtered = filterChannelsByQuery(scoped, uiState.query);
      const visible = filtered.slice(0, uiState.pageLimit);
      visibleChannelIds = visible.map((ch) => ch.id);

      el.viewTitle.textContent = getViewHeading(
        uiState.activeView,
        sortedCategories,
      );
      el.viewCount.textContent =
        uiState.query.trim().length > 0
          ? t("managerFilteredCount", [filtered.length, scoped.length])
          : t("commonCountItems", scoped.length);

      if (filtered.length === 0) {
        const empty = doc.createElement("div");
        empty.className = "ts-mgr-empty";
        empty.textContent =
          state.channels.length === 0
            ? t("managerEmptyNoSync")
            : t("managerEmptyNoMatch");
        el.mainContainer.appendChild(empty);
        syncSelectionBarAndToggle();
        return;
      }

      const grid = doc.createElement("div");
      grid.className = "ts-mgr-grid";

      for (const channel of visible) {
        const isSelected = uiState.selectedChannelIds.has(channel.id);

        const card = doc.createElement("article");
        card.className = "ts-mgr-card";
        card.dataset.selected = isSelected ? "true" : "false";

        const top = doc.createElement("div");
        top.className = "ts-mgr-card-top";

        const checkbox = doc.createElement("input");
        checkbox.type = "checkbox";
        checkbox.className = "ts-mgr-checkbox";
        checkbox.checked = isSelected;
        checkbox.setAttribute(
          "aria-label",
          t("commonSelectChannelAria", channel.name),
        );
        checkbox.addEventListener("change", () => {
          if (checkbox.checked) {
            uiState.selectedChannelIds.add(channel.id);
          } else {
            uiState.selectedChannelIds.delete(channel.id);
          }
          card.dataset.selected = checkbox.checked ? "true" : "false";
          syncSelectionBarAndToggle();
        });

        const avatar = createAvatar({
          name: channel.name,
          avatarUrl: channel.avatarUrl,
          size: 36,
        });

        const info = doc.createElement("div");
        info.className = "ts-mgr-card-info";

        const nameEl = doc.createElement("div");
        nameEl.className = "ts-mgr-card-name";
        nameEl.textContent = channel.name;
        nameEl.title = channel.name;
        info.appendChild(nameEl);

        if (channel.handle.trim().length > 0) {
          const handleEl = doc.createElement("div");
          handleEl.className = "ts-mgr-card-handle";
          handleEl.textContent = channel.handle;
          info.appendChild(handleEl);
        }

        const actions = doc.createElement("div");
        actions.className = "ts-mgr-card-actions";

        const starBtn = createStarButton({
          favorite: channel.favorite,
          onToggle: () => {
            void handleToggleFavorite(channel);
          },
        });

        const openLink = doc.createElement("a");
        openLink.className = "ts-icon-btn";
        openLink.href = buildChannelVideosUrl(channel);
        openLink.target = "_blank";
        openLink.rel = "noopener noreferrer";
        const openChannelTitle = t(
          "commonOpenChannelVideosTitle",
          channel.name,
        );
        openLink.title = openChannelTitle;
        openLink.setAttribute("aria-label", openChannelTitle);
        openLink.appendChild(createExternalLinkIcon(14));

        actions.append(starBtn, openLink);
        top.append(checkbox, avatar, info, actions);
        card.appendChild(top);

        const matchedCategories: CategoryRecord[] = [];
        for (const catId of channel.categoryIds) {
          const cat = categoryById.get(catId);
          if (cat) {
            matchedCategories.push(cat);
          }
        }
        if (matchedCategories.length > 0) {
          const pillsWrap = doc.createElement("div");
          pillsWrap.className = "ts-channel-pills";
          for (const cat of matchedCategories) {
            pillsWrap.appendChild(
              createCategoryPill({ name: cat.name, color: cat.color }),
            );
          }
          card.appendChild(pillsWrap);
        }

        cardByChannelId.set(channel.id, { card, checkbox });
        grid.appendChild(card);
      }

      el.mainContainer.appendChild(grid);

      if (filtered.length > uiState.pageLimit) {
        const moreWrap = doc.createElement("div");
        moreWrap.className = "ts-mgr-load-more-wrap";

        const moreBtn = doc.createElement("button");
        moreBtn.type = "button";
        moreBtn.className = "ts-btn";
        moreBtn.textContent = t(
          "commonLoadMoreRemaining",
          filtered.length - uiState.pageLimit,
        );
        moreBtn.addEventListener("click", () => {
          uiState.pageLimit += MANAGER_PAGE_SIZE;
          renderWorkspace();
        });

        moreWrap.appendChild(moreBtn);
        el.mainContainer.appendChild(moreWrap);
      }

      syncSelectionBarAndToggle();
    }

    function renderAll(): void {
      renderSidebar();
      renderWorkspace();
    }

    function applyState(nextState: TubeShelfState): void {
      uiState.state = nextState;
      settingsView.applyState(nextState);

      const validCatIds = new Set(nextState.categories.map((cat) => cat.id));
      if (
        uiState.activeView.kind === "category" &&
        !validCatIds.has(uiState.activeView.categoryId)
      ) {
        uiState.activeView = { kind: "all" };
        syncManagerUrl(win, uiState.activeView);
      }

      const sortedCats = getSortedCategories(nextState);
      if (!validCatIds.has(uiState.bulkCategoryId)) {
        uiState.bulkCategoryId = sortedCats[0]?.id ?? "";
      }

      const validChannelIds = new Set(nextState.channels.map((ch) => ch.id));
      pruneSelectionSet(uiState.selectedChannelIds, validChannelIds);

      renderAll();
    }

    async function refreshState(): Promise<void> {
      const result = await requestRuntime(
        { type: "TUBESHELF_GET_STATE" },
        "errLoadState",
        transport,
      );
      if (!result.ok) {
        toast.show(result.error);
        return;
      }
      stateStore.setState(result.data.state);
    }

    async function handleToggleFavorite(channel: ChannelRecord): Promise<void> {
      const result = await stateStore.commitStateMessage(
        {
          type: "TUBESHELF_TOGGLE_FAVORITE",
          channelId: channel.id,
        },
        "errToggleFavorite",
      );
      if (!result.ok) {
        toast.show(result.error);
      }
    }

    async function handleToggleCategoryRss(cat: CategoryRecord): Promise<void> {
      const result = await stateStore.commitStateMessage(
        {
          type: "TUBESHELF_UPDATE_CATEGORY",
          categoryId: cat.id,
          trackRssToday: !cat.trackRssToday,
        },
        "errUpdateRssTrack",
      );
      if (!result.ok) {
        toast.show(result.error);
      }
    }

    async function handleCreateCategory(): Promise<void> {
      const trimmed = el.newCatInput.value.trim();
      if (trimmed.length === 0) {
        toast.show(t("errCategoryNameEmpty"));
        el.newCatInput.focus();
        return;
      }

      el.newCatSubmit.disabled = true;
      try {
        const result = await stateStore.commitStateMessage(
          {
            type: "TUBESHELF_CREATE_CATEGORY",
            name: trimmed,
            color: uiState.newCategoryColor,
          },
          "errCreateCategory",
        );
        if (!result.ok) {
          toast.show(result.error);
          return;
        }
        el.newCatInput.value = "";
        toast.show(t("popupCategoryCreated", trimmed));
      } finally {
        el.newCatSubmit.disabled = false;
      }
    }

    async function handleBulkCategory(
      mode: BulkCategoryAssignMode,
    ): Promise<void> {
      const ids = Array.from(uiState.selectedChannelIds);
      const categoryId = uiState.bulkCategoryId;
      if (ids.length === 0 || !categoryId) return;

      const categoryName =
        uiState.state?.categories.find((cat) => cat.id === categoryId)?.name ??
        t("managerViewFallbackCat");

      const result = await requestRuntime(
        {
          type: "TUBESHELF_BULK_ASSIGN_CATEGORY",
          channelIds: ids,
          categoryId,
          mode,
        },
        "errBulkAssignCategory",
        transport,
      );
      if (!result.ok) {
        toast.show(result.error);
        return;
      }

      uiState.selectedChannelIds.clear();
      stateStore.setState(result.data.state);
      if (mode === "add") {
        toast.show(
          result.data.affectedCount > 0
            ? t("popupBulkAssignSuccess", [
                categoryName,
                result.data.affectedCount,
              ])
            : t("popupBulkAssignAlready", categoryName),
        );
      } else {
        toast.show(
          result.data.affectedCount > 0
            ? t("managerBulkRemovedCount", [
                categoryName,
                result.data.affectedCount,
              ])
            : t("managerBulkRemoveNone", categoryName),
        );
      }
    }

    async function handleBulkFavorite(favorite: boolean): Promise<void> {
      const ids = Array.from(uiState.selectedChannelIds);
      if (ids.length === 0) return;

      const result = await requestRuntime(
        {
          type: "TUBESHELF_BULK_SET_FAVORITE",
          channelIds: ids,
          favorite,
        },
        "errBulkSetFavorite",
        transport,
      );
      if (!result.ok) {
        toast.show(result.error);
        return;
      }

      uiState.selectedChannelIds.clear();
      stateStore.setState(result.data.state);
      if (favorite) {
        toast.show(
          result.data.affectedCount > 0
            ? t("popupBulkFavAdded", result.data.affectedCount)
            : t("popupBulkFavAlready"),
        );
      } else {
        toast.show(
          result.data.affectedCount > 0
            ? t("managerBulkFavRemovedCount", result.data.affectedCount)
            : t("managerBulkFavRemoveNone"),
        );
      }
    }

    async function runSync(): Promise<SettingsSyncRunResult> {
      el.syncButton.disabled = true;
      settingsView.setSyncDisabled(true);
      try {
        const result = await requestRuntime(
          { type: "TUBESHELF_TRIGGER_SYNC" },
          "errSyncRequestFailed",
          transport,
        );
        if (!result.ok) {
          toast.show(result.error);
          return { ok: false, error: result.error };
        }
        const notice = formatSyncTriggerNotice(result.data.result);
        if (notice.completed) {
          await refreshState();
          await settingsView.refreshLogUsage();
        }
        toast.show(notice.message);
        return { ok: true, message: notice.message, tone: notice.tone };
      } finally {
        el.syncButton.disabled = false;
        settingsView.setSyncDisabled(false);
      }
    }

    function selectView(view: ManagerView): void {
      uiState.activeView = view;
      uiState.pageLimit = MANAGER_PAGE_SIZE;
      syncManagerUrl(win, view);
      renderAll();
    }

    // Event bindings
    el.navAllButton.addEventListener("click", () => {
      selectView({ kind: "all" });
    });
    el.navUncatButton.addEventListener("click", () => {
      selectView({ kind: "uncat" });
    });
    el.navFavButton.addEventListener("click", () => {
      selectView({ kind: "fav" });
    });
    el.navSettingsButton.addEventListener("click", () => {
      selectView({ kind: "settings" });
    });
    el.settingsHeaderButton.addEventListener("click", () => {
      selectView({ kind: "settings" });
    });

    el.newCatSubmit.addEventListener("click", () => {
      void handleCreateCategory();
    });
    el.newCatInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        void handleCreateCategory();
      }
    });

    el.selectAllButton.addEventListener("click", () => {
      if (visibleChannelIds.length === 0) return;
      const nextSelected = toggleAllVisibleSelection(
        uiState.selectedChannelIds,
        visibleChannelIds,
      );
      for (const id of visibleChannelIds) {
        const refs = cardByChannelId.get(id);
        if (refs) {
          refs.checkbox.checked = nextSelected;
          refs.card.dataset.selected = nextSelected ? "true" : "false";
        }
      }
      syncSelectionBarAndToggle();
    });

    el.bulkCategorySelect.addEventListener("change", () => {
      uiState.bulkCategoryId = el.bulkCategorySelect.value;
      syncSelectionBarAndToggle();
    });

    el.bulkAddCatButton.addEventListener("click", () => {
      void handleBulkCategory("add");
    });
    el.bulkRemoveCatButton.addEventListener("click", () => {
      void handleBulkCategory("remove");
    });
    el.bulkFavAddButton.addEventListener("click", () => {
      void handleBulkFavorite(true);
    });
    el.bulkFavRemoveButton.addEventListener("click", () => {
      void handleBulkFavorite(false);
    });
    el.bulkClearButton.addEventListener("click", () => {
      uiState.selectedChannelIds.clear();
      for (const refs of cardByChannelId.values()) {
        refs.checkbox.checked = false;
        refs.card.dataset.selected = "false";
      }
      syncSelectionBarAndToggle();
    });

    el.syncButton.addEventListener("click", () => {
      void runSync();
    });

    unsubscribe = stateStore.subscribe((nextState) => {
      applyState(nextState);
    });

    renderAll();
    await stateStore.start();
    if (!stateStore.getState()) {
      toast.show(t("errLoadState"));
    }
  }

  function dispose(): void {
    unsubscribe?.();
    unsubscribe = null;
    if (ownsStateStore) {
      stateStore.dispose();
    }
    if (ownsToast) {
      toast.dismiss();
    }
  }

  return {
    start,
    dispose,
  };
}

if (
  typeof document !== "undefined" &&
  document.getElementById("app") !== null
) {
  void createManagerController().start();
}
