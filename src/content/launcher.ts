import {
  buildChannelVideosUrl,
  type ChannelRecord,
  filterChannelsByQuery,
} from "../domain";
import {
  type ContentStateStore,
  copyChannelLatestRssLinks,
  copyTextToClipboard,
  createLogger,
  getUiLanguage,
  type RuntimeMessage,
  type RuntimeResponse,
  requestRuntime,
  sendRuntimeMessage,
  t,
} from "../shared";
import {
  createChannelRow,
  createCloseIcon,
  createLinkIcon,
  createSearchInput,
  detectYouTubeTheme,
  type SearchInputHandle,
  type ToastController,
  type TubeShelfTheme,
} from "../ui";

import {
  createYouTubeLifecycleHub,
  type YouTubeLifecycleHub,
} from "./page-lifecycle";

export const LAUNCHER_ROOT_ID = "tubeshelf-launcher-root";

const MAX_VISIBLE_RESULTS = 50;
const logger = createLogger("launcher");

export interface LauncherControllerOptions {
  stateStore: ContentStateStore;
  toast?: ToastController;
  doc?: Document;
  win?: Window;
  detectTheme?: () => TubeShelfTheme;
  sendMessage?: (message: RuntimeMessage) => Promise<RuntimeResponse>;
  openUrl?: (url: string, newTab: boolean) => void;
  copyText?: (text: string) => Promise<boolean>;
  lifecycleHub?: YouTubeLifecycleHub;
}

export interface LauncherController {
  start(): void;
  open(): void;
  close(): void;
  toggle(): void;
  isOpen(): boolean;
  dispose(): void;
}

interface FocusableElement {
  focus(): void;
  isConnected?: boolean;
}

function isFocusableElement(value: unknown): value is FocusableElement {
  return (
    typeof value === "object" &&
    value !== null &&
    "focus" in value &&
    typeof value.focus === "function"
  );
}

function isButtonTarget(target: EventTarget | null): boolean {
  if (typeof Element === "undefined" || !(target instanceof Element)) {
    return false;
  }
  return Boolean(
    target.closest(
      ".ts-star-btn, .ts-launcher-copy-btn, .ts-launcher-close-btn, .ts-search-clear",
    ),
  );
}

function sortChannelsForLauncher(
  channels: readonly ChannelRecord[],
): ChannelRecord[] {
  return [...channels].sort((a, b) => {
    if (a.favorite !== b.favorite) {
      return a.favorite ? -1 : 1;
    }
    return a.name.localeCompare(b.name, getUiLanguage());
  });
}

function createFooterHintItem(
  doc: Document,
  keyLabel: string,
  description: string,
): HTMLSpanElement {
  const item = doc.createElement("span");
  item.className = "ts-launcher-hint";
  const kbd = doc.createElement("kbd");
  kbd.className = "ts-launcher-kbd";
  kbd.textContent = keyLabel;
  item.append(kbd, doc.createTextNode(` ${description}`));
  return item;
}

/**
 * Creates the Spotlight-style `Alt+Y` Quick Launcher command palette controller.
 */
export function createLauncherController(
  options: LauncherControllerOptions,
): LauncherController {
  const doc = options.doc ?? document;
  const win = options.win ?? window;
  const detectTheme = options.detectTheme ?? (() => detectYouTubeTheme(doc));
  const sendMessage = options.sendMessage ?? sendRuntimeMessage;
  const copyText =
    options.copyText ?? ((text: string) => copyTextToClipboard(text, doc));
  const openUrl =
    options.openUrl ??
    ((url: string, newTab: boolean) => {
      if (newTab) {
        win.open(url, "_blank", "noopener,noreferrer");
        return;
      }
      if (typeof win.location.assign === "function") {
        win.location.assign(url);
        return;
      }
      win.location.href = url;
    });

  let started = false;
  let openState = false;
  let query = "";
  let activeIndex = 0;
  let visibleChannels: ChannelRecord[] = [];
  let rowElements: HTMLDivElement[] = [];
  let pendingFavoriteChannelId: string | null = null;
  let pinnedSelectionChannelId: string | null = null;
  let isCopyingLinks = false;
  let lastFocusedElement: FocusableElement | null = null;

  let backdropEl: HTMLDivElement | null = null;
  let searchHandle: SearchInputHandle | null = null;
  let listEl: HTMLDivElement | null = null;

  let unsubscribeState: (() => void) | null = null;
  let ownedLifecycleHub: YouTubeLifecycleHub | null = null;
  let unsubscribeThemeChange: (() => void) | null = null;
  let unsubscribeNavigate: (() => void) | null = null;
  let keyListenersAttached = false;

  function syncTheme(): void {
    if (backdropEl) {
      backdropEl.dataset.ytTheme = detectTheme();
    }
  }

  function updateActiveRowAttributes(): void {
    if (!listEl) {
      return;
    }
    for (let i = 0; i < rowElements.length; i += 1) {
      const row = rowElements[i];
      if (!row) {
        continue;
      }
      const isActive = i === activeIndex;
      row.dataset.active = isActive ? "true" : "false";
      row.setAttribute("aria-selected", isActive ? "true" : "false");
    }

    const activeRow = rowElements[activeIndex];
    if (activeRow) {
      listEl.setAttribute("aria-activedescendant", activeRow.id);
      if (typeof activeRow.scrollIntoView === "function") {
        activeRow.scrollIntoView({ block: "nearest" });
      }
    } else {
      listEl.removeAttribute("aria-activedescendant");
    }
  }

  function setActiveIndex(nextIndex: number): void {
    if (visibleChannels.length === 0) {
      activeIndex = 0;
      return;
    }
    const clamped =
      ((nextIndex % visibleChannels.length) + visibleChannels.length) %
      visibleChannels.length;
    if (
      clamped === activeIndex &&
      rowElements[clamped]?.dataset.active === "true"
    ) {
      return;
    }
    activeIndex = clamped;
    updateActiveRowAttributes();
  }

  function getActiveChannel(): ChannelRecord | null {
    return visibleChannels[activeIndex] ?? null;
  }

  function openChannel(channel: ChannelRecord, newTab: boolean): void {
    const targetUrl = buildChannelVideosUrl(channel);
    close();
    openUrl(targetUrl, newTab);
  }

  async function toggleFavorite(channel: ChannelRecord): Promise<void> {
    if (pendingFavoriteChannelId === channel.id) {
      return;
    }
    pendingFavoriteChannelId = channel.id;
    try {
      const result = await requestRuntime(
        {
          type: "TUBESHELF_TOGGLE_FAVORITE",
          channelId: channel.id,
        },
        "errToggleFavorite",
        sendMessage,
      );
      if (!result.ok) {
        options.toast?.show(result.error);
        return;
      }

      const wasListFocused = Boolean(
        listEl &&
          (doc.activeElement === listEl ||
            (typeof Node !== "undefined" &&
              doc.activeElement instanceof Node &&
              listEl.contains(doc.activeElement))),
      );

      pinnedSelectionChannelId = channel.id;
      try {
        options.stateStore.setState(result.data.state);
      } finally {
        pinnedSelectionChannelId = null;
      }
      if (openState && wasListFocused) {
        listEl?.focus();
      }

      const updated = result.data.state.channels.find(
        (item) => item.id === channel.id,
      );
      options.toast?.show(
        updated?.favorite
          ? t("launcherFavAdded", channel.name)
          : t("launcherFavRemoved", channel.name),
      );
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      await logger.warn("Failed to toggle favorite in launcher", {
        channelId: channel.id,
        error: errMsg,
      });
      options.toast?.show(t("errToggleFavoriteGeneric"));
    } finally {
      pendingFavoriteChannelId = null;
    }
  }

  async function copyLatestLinks(channel: ChannelRecord): Promise<void> {
    if (isCopyingLinks) {
      return;
    }
    isCopyingLinks = true;
    try {
      const res = await copyChannelLatestRssLinks({
        channelId: channel.id,
        transport: sendMessage,
        copyText,
      });
      if (!res.ok) {
        switch (res.reason) {
          case "fetch_failed":
            options.toast?.show(res.error);
            return;
          case "empty":
            options.toast?.show(t("launcherRssEmpty", channel.name));
            return;
          case "clipboard_failed":
            options.toast?.show(t("commonClipboardCopyFailed"));
            return;
        }
      }
      options.toast?.show(t("launcherRssCopied", [channel.name, res.count]));
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      await logger.warn("Failed to copy latest channel links in launcher", {
        channelId: channel.id,
        error: errMsg,
      });
      options.toast?.show(t("errCopyRss"));
    } finally {
      isCopyingLinks = false;
    }
  }

  function renderStatusMessage(text: string): HTMLDivElement {
    const empty = doc.createElement("div");
    empty.className = "ts-launcher-empty";
    empty.textContent = text;
    return empty;
  }

  function renderList(preferredChannelId?: string): void {
    if (!listEl) {
      return;
    }
    const state = options.stateStore.getState();
    const fragment = doc.createDocumentFragment();
    visibleChannels = [];
    rowElements = [];

    if (!state) {
      activeIndex = 0;
      listEl.removeAttribute("aria-activedescendant");
      fragment.appendChild(renderStatusMessage(t("launcherLoading")));
      listEl.replaceChildren(fragment);
      return;
    }

    if (state.channels.length === 0) {
      activeIndex = 0;
      listEl.removeAttribute("aria-activedescendant");
      fragment.appendChild(renderStatusMessage(t("launcherNoChannels")));
      listEl.replaceChildren(fragment);
      return;
    }

    const filtered = sortChannelsForLauncher(
      filterChannelsByQuery(state.channels, query),
    );
    if (filtered.length === 0) {
      activeIndex = 0;
      listEl.removeAttribute("aria-activedescendant");
      fragment.appendChild(
        renderStatusMessage(t("launcherNoSearchMatch", query.trim())),
      );
      listEl.replaceChildren(fragment);
      return;
    }

    const capped = filtered.slice(0, MAX_VISIBLE_RESULTS);
    visibleChannels = capped;

    const targetId =
      preferredChannelId ?? visibleChannels[activeIndex]?.id ?? null;
    const matchedIdx = targetId
      ? capped.findIndex((ch) => ch.id === targetId)
      : -1;
    activeIndex = Math.max(matchedIdx, 0);

    for (let i = 0; i < capped.length; i += 1) {
      const channel = capped[i];
      if (!channel) {
        continue;
      }

      const copyButton = doc.createElement("button");
      copyButton.type = "button";
      copyButton.className = "ts-icon-btn ts-launcher-copy-btn";
      copyButton.title = t("launcherCopyTitle");
      copyButton.setAttribute(
        "aria-label",
        t("launcherCopyAria", channel.name),
      );
      copyButton.appendChild(createLinkIcon(14));
      copyButton.addEventListener("click", (event) => {
        event.stopPropagation();
        setActiveIndex(i);
        void copyLatestLinks(channel);
      });

      const row = createChannelRow({
        channel,
        categories: state.categories,
        onOpen: (ch) => openChannel(ch, false),
        onToggleFavorite: (ch) => {
          setActiveIndex(i);
          void toggleFavorite(ch);
        },
        rightSlot: copyButton,
      });

      row.className = "ts-channel-row ts-launcher-row";
      row.id = `tubeshelf-launcher-opt-${i}`;
      row.setAttribute("role", "option");
      row.dataset.channelId = channel.id;
      const isActive = i === activeIndex;
      row.dataset.active = isActive ? "true" : "false";
      row.setAttribute("aria-selected", isActive ? "true" : "false");
      row.addEventListener("mouseenter", () => {
        setActiveIndex(i);
      });

      rowElements.push(row);
      fragment.appendChild(row);
    }

    if (filtered.length > MAX_VISIBLE_RESULTS) {
      const moreNotice = doc.createElement("div");
      moreNotice.className = "ts-launcher-more";
      moreNotice.textContent = t("launcherMoreNotice", [
        MAX_VISIBLE_RESULTS,
        filtered.length,
      ]);
      fragment.appendChild(moreNotice);
    }

    listEl.replaceChildren(fragment);
    updateActiveRowAttributes();
  }

  function buildModalElements(): HTMLDivElement {
    const backdrop = doc.createElement("div");
    backdrop.id = LAUNCHER_ROOT_ID;
    backdrop.className = "tubeshelf-root ts-launcher-backdrop";
    backdrop.dataset.ytTheme = detectTheme();
    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop) {
        close();
      }
    });

    const modal = doc.createElement("div");
    modal.className = "ts-launcher-modal";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-label", t("launcherAria"));

    const header = doc.createElement("div");
    header.className = "ts-launcher-header";

    const search = createSearchInput({
      placeholder: t("commonChannelSearchPlaceholder"),
      value: query,
      ariaLabel: t("launcherSearchAria"),
      onInput: (nextValue) => {
        query = nextValue;
        activeIndex = 0;
        renderList();
      },
    });
    search.element.classList.add("ts-launcher-search");

    const escKbd = doc.createElement("kbd");
    escKbd.className = "ts-launcher-kbd";
    escKbd.textContent = "Esc";

    const closeBtn = doc.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "ts-icon-btn ts-launcher-close-btn";
    closeBtn.title = t("launcherCloseTitle");
    closeBtn.setAttribute("aria-label", t("launcherCloseAria"));
    closeBtn.appendChild(createCloseIcon(15));
    closeBtn.addEventListener("click", () => {
      close();
    });

    header.append(search.element, escKbd, closeBtn);

    const list = doc.createElement("div");
    list.className = "ts-launcher-list";
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", t("launcherListAria"));
    list.tabIndex = -1;

    const footer = doc.createElement("div");
    footer.className = "ts-launcher-footer";

    const hints = doc.createElement("div");
    hints.className = "ts-launcher-hints";
    hints.append(
      createFooterHintItem(doc, "↑↓", t("launcherHintMove")),
      doc.createTextNode(" · "),
      createFooterHintItem(doc, "Enter", t("launcherHintOpen")),
      doc.createTextNode(" · "),
      createFooterHintItem(doc, "S", t("launcherHintFav")),
      doc.createTextNode(" · "),
      createFooterHintItem(doc, "C", t("launcherHintCopy")),
    );
    footer.appendChild(hints);

    modal.append(header, list, footer);
    backdrop.appendChild(modal);

    backdropEl = backdrop;
    searchHandle = search;
    listEl = list;
    return backdrop;
  }

  const handleStopKeyPropagation = (event: KeyboardEvent): void => {
    if (!openState) {
      return;
    }
    event.stopPropagation();
  };

  const handleKeyDown = (event: KeyboardEvent): void => {
    if (!openState) {
      return;
    }
    event.stopPropagation();

    if (event.isComposing) {
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }

    const inSearchInput =
      searchHandle !== null && event.target === searchHandle.input;

    if (inSearchInput) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveIndex(activeIndex + 1);
        listEl?.focus();
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveIndex(activeIndex - 1);
        listEl?.focus();
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        const active = getActiveChannel();
        if (active) {
          openChannel(active, event.ctrlKey || event.metaKey);
        }
        return;
      }
      if (event.altKey && !event.ctrlKey && !event.metaKey) {
        const lowerKey = event.key.toLowerCase();
        if (lowerKey === "s") {
          event.preventDefault();
          const active = getActiveChannel();
          if (active) {
            void toggleFavorite(active);
          }
          return;
        }
        if (lowerKey === "c") {
          event.preventDefault();
          const active = getActiveChannel();
          if (active) {
            void copyLatestLinks(active);
          }
          return;
        }
      }
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex(activeIndex + 1);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex(activeIndex - 1);
      return;
    }
    if (event.key === "Enter") {
      if (isButtonTarget(event.target)) {
        return;
      }
      event.preventDefault();
      const active = getActiveChannel();
      if (active) {
        openChannel(active, event.ctrlKey || event.metaKey);
      }
      return;
    }

    if (!event.ctrlKey && !event.metaKey && !event.altKey) {
      const lowerKey = event.key.toLowerCase();
      if (lowerKey === "s") {
        event.preventDefault();
        const active = getActiveChannel();
        if (active) {
          void toggleFavorite(active);
        }
        return;
      }
      if (lowerKey === "c") {
        event.preventDefault();
        const active = getActiveChannel();
        if (active) {
          void copyLatestLinks(active);
        }
        return;
      }
      if (event.key === "/" || event.key === "Backspace") {
        event.preventDefault();
        searchHandle?.focus();
      }
    }
  };

  function attachKeyListeners(): void {
    if (keyListenersAttached) {
      return;
    }
    keyListenersAttached = true;
    doc.addEventListener("keydown", handleKeyDown, true);
    doc.addEventListener("keyup", handleStopKeyPropagation, true);
    doc.addEventListener("keypress", handleStopKeyPropagation, true);
  }

  function detachKeyListeners(): void {
    if (!keyListenersAttached) {
      return;
    }
    keyListenersAttached = false;
    doc.removeEventListener("keydown", handleKeyDown, true);
    doc.removeEventListener("keyup", handleStopKeyPropagation, true);
    doc.removeEventListener("keypress", handleStopKeyPropagation, true);
  }

  function open(): void {
    if (openState) {
      searchHandle?.focus();
      return;
    }

    const activeEl = doc.activeElement;
    lastFocusedElement = isFocusableElement(activeEl) ? activeEl : null;

    openState = true;
    query = "";
    activeIndex = 0;

    const existing = doc.querySelector(`#${LAUNCHER_ROOT_ID}`);
    existing?.remove();

    const mountTarget = doc.body ?? doc.documentElement;
    const backdrop = buildModalElements();
    mountTarget.appendChild(backdrop);

    syncTheme();
    renderList();
    attachKeyListeners();
    searchHandle?.focus();

    if (options.stateStore.getState() === null) {
      void options.stateStore.start().catch((error) => {
        void logger.warn("Failed to load state when opening launcher", {
          error: error instanceof Error ? error.message : String(error),
        });
      });
    }
  }

  function close(): void {
    if (!openState) {
      return;
    }
    openState = false;
    detachKeyListeners();
    backdropEl?.remove();
    backdropEl = null;
    searchHandle = null;
    listEl = null;
    visibleChannels = [];
    rowElements = [];

    const toRestore = lastFocusedElement;
    lastFocusedElement = null;
    if (toRestore && toRestore.isConnected !== false) {
      toRestore.focus();
    }
  }

  function toggle(): void {
    if (openState) {
      close();
    } else {
      open();
    }
  }

  const handleNavigateFinish = (): void => {
    close();
  };

  function start(): void {
    if (started) {
      return;
    }
    started = true;

    unsubscribeState = options.stateStore.subscribe(() => {
      if (openState) {
        const selectedId = pinnedSelectionChannelId ?? getActiveChannel()?.id;
        renderList(selectedId);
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
    unsubscribeThemeChange = hub.onThemeChange((theme) => {
      if (openState && backdropEl) {
        backdropEl.dataset.ytTheme = theme;
      }
    });
  }

  function dispose(): void {
    started = false;
    close();
    unsubscribeState?.();
    unsubscribeState = null;
    unsubscribeThemeChange?.();
    unsubscribeThemeChange = null;
    unsubscribeNavigate?.();
    unsubscribeNavigate = null;
    ownedLifecycleHub?.dispose();
    ownedLifecycleHub = null;
  }

  return {
    start,
    open,
    close,
    toggle,
    isOpen: () => openState,
    dispose,
  };
}
