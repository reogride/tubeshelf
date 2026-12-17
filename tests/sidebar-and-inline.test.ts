import { afterEach, describe, expect, it, vi } from "vitest";
import { createInlineControlsController } from "../src/content/inline-controls";
import {
  createSidebarController,
  SIDEBAR_ROOT_ID,
} from "../src/content/sidebar";
import {
  createCategory,
  createDefaultState,
  type KstTodaySummary,
  reconcileSubscriptions,
  setChannelCategories,
  type TubeShelfState,
  toggleCategoryRssTrack,
  toggleChannelFavorite,
  upsertChannel,
} from "../src/domain";
import {
  createContentStateStore,
  RSS_CACHE_STORAGE_KEY,
  type RuntimeMessage,
  type RuntimeResponse,
} from "../src/shared";

interface FakeEvent {
  target: FakeElement | null;
  key?: string;
  defaultPrevented: boolean;
  stopped: boolean;
  preventDefault: () => void;
  stopPropagation: () => void;
}

class FakeNode {
  parentElement: FakeElement | null = null;
  textContent: string | null = "";

  remove(): void {
    if (!this.parentElement) return;
    this.parentElement.childNodes = this.parentElement.childNodes.filter(
      (child) => child !== this,
    );
    this.parentElement = null;
  }
}

class FakeElement extends FakeNode {
  tagName: string;
  id = "";
  className = "";
  href = "";
  title = "";
  src = "";
  currentSrc = "";
  alt = "";
  loading = "";
  decoding = "";
  referrerPolicy = "";
  type = "";
  value = "";
  placeholder = "";
  checked = false;
  disabled = false;
  hidden = false;
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  childNodes: FakeNode[] = [];
  listeners = new Map<string, Array<(event: FakeEvent) => void>>();
  wrappedJSObject?: unknown;
  rect = {
    left: 120,
    bottom: 200,
    top: 164,
    right: 200,
    width: 80,
    height: 36,
  };

  constructor(tagName: string) {
    super();
    this.tagName = tagName.toUpperCase();
  }

  get children(): FakeElement[] {
    return this.childNodes.filter(
      (node): node is FakeElement => node instanceof FakeElement,
    );
  }

  get nextSibling(): FakeNode | null {
    if (!this.parentElement) return null;
    const idx = this.parentElement.childNodes.indexOf(this);
    return idx >= 0 ? (this.parentElement.childNodes[idx + 1] ?? null) : null;
  }

  get nextElementSibling(): FakeElement | null {
    if (!this.parentElement) return null;
    const siblings = this.parentElement.children;
    const idx = siblings.indexOf(this);
    return idx >= 0 ? (siblings[idx + 1] ?? null) : null;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === "id") this.id = value;
  }

  getAttribute(name: string): string | null {
    if (name === "id" && this.id) return this.id;
    if (name === "href" && this.href) return this.href;
    if (name === "src" && this.src) return this.src;
    return this.attributes.get(name) ?? null;
  }

  hasAttribute(name: string): boolean {
    if (name === "hidden") return this.hidden || this.attributes.has("hidden");
    return this.attributes.has(name);
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
    if (name === "hidden") this.hidden = false;
  }

  append(...nodes: Array<FakeNode | string>): void {
    for (const item of nodes) {
      const node =
        typeof item === "string"
          ? Object.assign(new FakeNode(), { textContent: item })
          : item;
      node.remove();
      node.parentElement = this;
      this.childNodes.push(node);
    }
  }

  prepend(...nodes: FakeNode[]): void {
    for (let i = nodes.length - 1; i >= 0; i -= 1) {
      const node = nodes[i];
      if (!node) continue;
      node.remove();
      node.parentElement = this;
      this.childNodes.unshift(node);
    }
  }

  appendChild(node: FakeNode): FakeNode {
    node.remove();
    node.parentElement = this;
    this.childNodes.push(node);
    return node;
  }

  insertBefore(node: FakeNode, refNode: FakeNode | null): FakeNode {
    if (!refNode) {
      return this.appendChild(node);
    }
    node.remove();
    node.parentElement = this;
    const idx = this.childNodes.indexOf(refNode);
    if (idx === -1) {
      this.childNodes.push(node);
    } else {
      this.childNodes.splice(idx, 0, node);
    }
    return node;
  }

  replaceChildren(...nodes: FakeNode[]): void {
    for (const existing of [...this.childNodes]) {
      existing.parentElement = null;
    }
    this.childNodes = [];
    for (const node of nodes) {
      if (node instanceof FakeElement && node.tagName === "#FRAGMENT") {
        for (const child of [...node.childNodes]) {
          this.appendChild(child);
        }
      } else {
        this.appendChild(node);
      }
    }
  }

  contains(target: FakeNode | null): boolean {
    if (!target) return false;
    if (target === this) return true;
    return this.children.some((child) => child.contains(target));
  }

  getBoundingClientRect() {
    return this.rect;
  }

  matches(selector: string): boolean {
    const parts = selector
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    return parts.some((part) => matchDescendantChain(this, part));
  }

  querySelectorAll(selector: string): FakeElement[] {
    const results: FakeElement[] = [];
    const seen = new Set<FakeElement>();
    const subSelectors = selector
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const visit = (el: FakeElement) => {
      for (const child of el.children) {
        if (
          subSelectors.some((sub) => matchDescendantChain(child, sub, this)) &&
          !seen.has(child)
        ) {
          seen.add(child);
          results.push(child);
        }
        visit(child);
      }
    };
    visit(this);
    return results;
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  addEventListener(event: string, cb: (event: FakeEvent) => void): void {
    const list = this.listeners.get(event) ?? [];
    list.push(cb);
    this.listeners.set(event, list);
  }

  removeEventListener(event: string, cb: (event: FakeEvent) => void): void {
    const list = this.listeners.get(event) ?? [];
    this.listeners.set(
      event,
      list.filter((fn) => fn !== cb),
    );
  }

  dispatchEvent(eventName: string, extra?: Partial<FakeEvent>): FakeEvent {
    const event: FakeEvent = {
      target: extra?.target ?? this,
      key: extra?.key,
      defaultPrevented: false,
      stopped: false,
      preventDefault: () => {
        event.defaultPrevented = true;
      },
      stopPropagation: () => {
        event.stopped = true;
      },
    };
    for (const cb of this.listeners.get(eventName) ?? []) {
      cb(event);
    }
    return event;
  }

  click(): void {
    if (this.disabled) return;
    if (this.tagName === "INPUT" && this.type === "checkbox") {
      this.checked = !this.checked;
      this.dispatchEvent("change");
      return;
    }
    this.dispatchEvent("click");
  }

  focus(): void {}
}

function matchSingleToken(el: FakeElement, token: string): boolean {
  let remaining = token.trim();
  if (!remaining) return false;

  const attrMatches = [
    ...remaining.matchAll(/\[([^\]=*~]+)(?:(\*?=)["']([^"']*)["'])?\]/g),
  ];
  for (const m of attrMatches) {
    remaining = remaining.replace(m[0], "");
    const attrName = m[1] ?? "";
    const op = m[2];
    const expected = m[3] ?? "";
    const actual = el.getAttribute(attrName);
    if (!op) {
      if (!el.hasAttribute(attrName)) return false;
    } else if (op === "=") {
      if (actual !== expected) return false;
    } else if (op === "*=") {
      if (!actual?.includes(expected)) return false;
    }
  }

  const idMatch = remaining.match(/#([A-Za-z0-9_-]+)/);
  if (idMatch) {
    remaining = remaining.replace(idMatch[0], "");
    if (el.id !== idMatch[1]) return false;
  }

  const classMatches = [...remaining.matchAll(/\.([A-Za-z0-9_-]+)/g)];
  for (const m of classMatches) {
    remaining = remaining.replace(m[0], "");
    const classes = el.className.split(/\s+/).filter(Boolean);
    if (!classes.includes(m[1] ?? "")) return false;
  }

  if (
    remaining.length > 0 &&
    el.tagName.toLowerCase() !== remaining.toLowerCase()
  ) {
    return false;
  }

  return true;
}

function matchDescendantChain(
  el: FakeElement,
  selector: string,
  boundary?: FakeElement,
): boolean {
  const parts = selector.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return false;
  const last = parts[parts.length - 1];
  if (!last || !matchSingleToken(el, last)) return false;

  let cur: FakeElement | null = el.parentElement;
  for (let i = parts.length - 2; i >= 0; i -= 1) {
    const part = parts[i];
    if (!part) continue;
    while (cur && cur !== boundary && !matchSingleToken(cur, part)) {
      cur = cur.parentElement;
    }
    if (!cur || cur === boundary) {
      return false;
    }
    cur = cur.parentElement;
  }
  return true;
}

function createFakeDomEnv(initialPathname = "/") {
  const documentElement = new FakeElement("html");
  const head = new FakeElement("head");
  const body = new FakeElement("body");
  documentElement.append(head, body);

  const docListeners = new Map<string, Array<(event: FakeEvent) => void>>();

  const fakeDoc = {
    documentElement,
    head,
    body,
    createElement: (tag: string) => new FakeElement(tag),
    createElementNS: (_ns: string, tag: string) => new FakeElement(tag),
    createTextNode: (text: string) =>
      Object.assign(new FakeNode(), { textContent: text }),
    createDocumentFragment: () => new FakeElement("#FRAGMENT"),
    querySelectorAll: (selector: string) =>
      documentElement.querySelectorAll(selector),
    querySelector: (selector: string) =>
      documentElement.querySelector(selector),
    addEventListener: (event: string, cb: (event: FakeEvent) => void) => {
      const list = docListeners.get(event) ?? [];
      list.push(cb);
      docListeners.set(event, list);
    },
    removeEventListener: (event: string, cb: (event: FakeEvent) => void) => {
      const list = docListeners.get(event) ?? [];
      docListeners.set(
        event,
        list.filter((fn) => fn !== cb),
      );
    },
    dispatchDocEvent: (eventName: string, extra?: Partial<FakeEvent>) => {
      const event: FakeEvent = {
        target: extra?.target ?? null,
        key: extra?.key,
        defaultPrevented: false,
        stopped: false,
        preventDefault: () => {
          event.defaultPrevented = true;
        },
        stopPropagation: () => {
          event.stopped = true;
        },
      };
      for (const cb of docListeners.get(eventName) ?? []) {
        cb(event);
      }
      return event;
    },
  };

  const winListeners = new Map<string, Array<(event: FakeEvent) => void>>();
  const fakeWin = {
    location: { pathname: initialPathname },
    innerWidth: 1280,
    innerHeight: 720,
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    addEventListener: (event: string, cb: (event: FakeEvent) => void) => {
      const list = winListeners.get(event) ?? [];
      list.push(cb);
      winListeners.set(event, list);
    },
    removeEventListener: (event: string, cb: (event: FakeEvent) => void) => {
      const list = winListeners.get(event) ?? [];
      winListeners.set(
        event,
        list.filter((fn) => fn !== cb),
      );
    },
    emitNavigateFinish: (nextPath?: string) => {
      if (nextPath !== undefined) {
        fakeWin.location.pathname = nextPath;
      }
      const event: FakeEvent = {
        target: null,
        defaultPrevented: false,
        stopped: false,
        preventDefault: () => {},
        stopPropagation: () => {},
      };
      for (const cb of winListeners.get("yt-navigate-finish") ?? []) {
        cb(event);
      }
    },
  };

  vi.stubGlobal("document", fakeDoc);
  return {
    fakeDoc,
    fakeWin,
    doc: fakeDoc as unknown as Document,
    win: fakeWin as unknown as Window,
  };
}

function createSampleState(): TubeShelfState {
  let state = createDefaultState();
  state = reconcileSubscriptions(
    state,
    [
      {
        id: "UC_fav_001",
        name: "Favorite Channel",
        handle: "@favone",
        url: "https://www.youtube.com/@favone",
        avatarUrl: "",
      },
      {
        id: "UC_cat_002",
        name: "Dev Channel",
        handle: "@devtwo",
        url: "https://www.youtube.com/@devtwo",
        avatarUrl: "",
      },
      {
        id: "UC_uncat_003",
        name: "Uncat Channel",
        handle: "@uncatthree",
        url: "https://www.youtube.com/@uncatthree",
        avatarUrl: "",
      },
    ],
    "2026-03-01T00:00:00.000Z",
  ).nextState;

  const catRes = createCategory(state, { name: "개발" });
  if (catRes.ok) state = catRes.value;
  const favRes = toggleChannelFavorite(state, "UC_fav_001");
  if (favRes.ok) state = favRes.value;
  const catId = state.categories[0]?.id ?? "";
  const assignRes = setChannelCategories(state, "UC_cat_002", [catId]);
  if (assignRes.ok) state = assignRes.value;
  return state;
}

describe("YouTube left sidebar and inline classification controls", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("mounts sidebar idempotently above native Subscriptions, toggles folders, and opens uncat manager", async () => {
    const { fakeDoc, fakeWin, doc, win } = createFakeDomEnv("/");
    fakeDoc.documentElement.setAttribute("dark", "");

    const guide = new FakeElement("ytd-guide-renderer");
    const sections = new FakeElement("div");
    sections.id = "sections";
    const homeSection = new FakeElement("ytd-guide-section-renderer");
    const subsSection = new FakeElement("ytd-guide-section-renderer");
    const subsLink = new FakeElement("a");
    subsLink.href = "/feed/subscriptions";
    subsSection.appendChild(subsLink);
    sections.append(homeSection, subsSection);
    guide.appendChild(sections);
    fakeDoc.body.appendChild(guide);

    const state = createSampleState();
    const sentMessages: RuntimeMessage[] = [];
    const store = createContentStateStore({
      fetchState: async () => state,
      addStorageListener: () => {},
      removeStorageListener: () => {},
    });
    await store.start();

    const sidebar = createSidebarController({
      stateStore: store,
      doc,
      win,
      sendMessage: async (msg) => {
        sentMessages.push(msg);
        return { ok: true, type: "TUBESHELF_OPEN_MANAGER" };
      },
    });
    sidebar.start();

    // Mounted once right before Subscriptions section
    expect(sections.children.map((c) => c.id || c.tagName)).toEqual([
      "YTD-GUIDE-SECTION-RENDERER",
      SIDEBAR_ROOT_ID,
      "YTD-GUIDE-SECTION-RENDERER",
    ]);

    const sidebarEl = fakeDoc.querySelector(`#${SIDEBAR_ROOT_ID}`);
    expect(sidebarEl?.dataset.ytTheme).toBe("dark");

    // Favorites link points to /videos
    const favLinks =
      sidebarEl?.querySelectorAll(".ts-sidebar-channel-link") ?? [];
    expect(favLinks.length).toBe(1);
    expect(favLinks[0]?.href).toBe("https://www.youtube.com/@favone/videos");

    // Re-navigating does not duplicate sidebar
    fakeWin.emitNavigateFinish("/feed/subscriptions");
    expect(fakeDoc.querySelectorAll(`#${SIDEBAR_ROOT_ID}`).length).toBe(1);

    // Expanding category persists across state updates
    const catBtn = sidebarEl?.querySelector(".ts-sidebar-cat-btn");
    expect(catBtn?.getAttribute("aria-expanded")).toBe("false");
    catBtn?.click();

    const expandedLinks =
      sidebarEl?.querySelectorAll(".ts-sidebar-channel-link") ?? [];
    expect(expandedLinks.length).toBe(2);
    expect(expandedLinks[1]?.href).toBe(
      "https://www.youtube.com/@devtwo/videos",
    );

    // Light theme switch reflected on refresh
    fakeDoc.documentElement.removeAttribute("dark");
    sidebar.refresh();
    expect(sidebarEl?.dataset.ytTheme).toBe("light");

    // Uncategorized button opens Manager with view: "uncat"
    const uncatBtn = sidebarEl?.querySelector(".ts-sidebar-uncat-btn");
    expect(uncatBtn?.querySelector(".ts-sidebar-count")?.textContent).toBe("2");
    uncatBtn?.click();
    expect(sentMessages).toEqual([
      { type: "TUBESHELF_OPEN_MANAGER", view: "uncat" },
    ]);

    sidebar.dispose();
    store.dispose();
  });

  it("mounts inline controls on watch/channel pages, upserts missing channel, assigns categories & creates inline category", async () => {
    const { fakeDoc, fakeWin, doc, win } = createFakeDomEnv("/watch");

    // Build /watch DOM for an unsubscribed/unstored channel
    const watchFlexy = new FakeElement("ytd-watch-flexy");
    watchFlexy.wrappedJSObject = {
      __data: {
        data: {
          videoDetails: {
            channelId: "UC_new_watch_99",
            author: "New Watch Channel",
          },
        },
      },
    };
    const owner = new FakeElement("div");
    owner.id = "owner";
    const subBtn = new FakeElement("div");
    subBtn.id = "subscribe-button";
    owner.appendChild(subBtn);
    watchFlexy.appendChild(owner);
    fakeDoc.body.appendChild(watchFlexy);

    let serverState = createSampleState();
    const sentMessages: RuntimeMessage[] = [];
    const toasts: string[] = [];

    const store = createContentStateStore({
      fetchState: async () => serverState,
      addStorageListener: () => {},
      removeStorageListener: () => {},
    });
    await store.start();

    const inline = createInlineControlsController({
      stateStore: store,
      doc,
      win,
      now: () => "2026-03-05T00:00:00.000Z",
      toast: {
        show: (m) => toasts.push(m),
        showProgress: () => {},
        updateProgress: () => {},
        complete: (m) => toasts.push(m),
        dismiss: () => {},
      },
      sendMessage: async (msg): Promise<RuntimeResponse> => {
        sentMessages.push(msg);
        if (msg.type === "TUBESHELF_UPSERT_CHANNEL") {
          const res = upsertChannel(serverState, msg.channel, msg.nowIso);
          if (res.ok) {
            serverState = res.value;
            return { ok: true, type: msg.type, state: serverState };
          }
        }
        if (msg.type === "TUBESHELF_TOGGLE_FAVORITE") {
          const res = toggleChannelFavorite(serverState, msg.channelId);
          if (res.ok) {
            serverState = res.value;
            return { ok: true, type: msg.type, state: serverState };
          }
        }
        if (msg.type === "TUBESHELF_CREATE_CATEGORY") {
          const res = createCategory(serverState, { name: msg.name });
          if (res.ok) {
            serverState = res.value;
            return { ok: true, type: msg.type, state: serverState };
          }
        }
        if (msg.type === "TUBESHELF_SET_CHANNEL_CATEGORIES") {
          const res = setChannelCategories(
            serverState,
            msg.channelId,
            msg.categoryIds,
          );
          if (res.ok) {
            serverState = res.value;
            return { ok: true, type: msg.type, state: serverState };
          }
        }
        return { ok: false, error: "Unhandled in mock" };
      },
    });

    inline.start();

    // Controls mounted right after #subscribe-button
    expect(owner.children.map((c) => c.id)).toEqual([
      "subscribe-button",
      "tubeshelf-inline-controls",
    ]);

    // Clicking [★] auto-upserts channel then toggles favorite
    const starBtn = fakeDoc.querySelector(".ts-inline-star-btn");
    starBtn?.click();
    await new Promise((r) => setTimeout(r, 0));

    expect(sentMessages.map((m) => m.type)).toEqual([
      "TUBESHELF_UPSERT_CHANNEL",
      "TUBESHELF_TOGGLE_FAVORITE",
    ]);
    expect(starBtn?.getAttribute("aria-pressed")).toBe("true");
    expect(toasts.at(-1)).toContain("즐겨찾기에 추가");

    // Open classify popover & check existing category
    const classifyBtn = fakeDoc.querySelector(".ts-inline-classify-btn");
    classifyBtn?.click();
    const popover = fakeDoc.querySelector("#tubeshelf-classify-popover");
    expect(popover).not.toBeNull();

    const firstCheckbox = popover?.querySelector(".ts-popover-checkbox");
    firstCheckbox?.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(
      fakeDoc.querySelector(".ts-inline-classify-label")?.textContent,
    ).toBe("분류 (1)");

    // Inline "+ 새 카테고리 추가" creates and immediately assigns to channel
    const input = popover?.querySelector(".ts-popover-input");
    const form = popover?.querySelector(".ts-popover-form");
    expect(input).not.toBeNull();
    if (input) input.value = "AI 뉴스";
    form?.dispatchEvent("submit");
    await new Promise((r) => setTimeout(r, 0));

    expect(
      fakeDoc.querySelector(".ts-inline-classify-label")?.textContent,
    ).toBe("분류 (2)");
    expect(popover?.querySelectorAll(".ts-popover-checkbox").length).toBe(2);

    // Escape closes popover
    fakeDoc.dispatchDocEvent("keydown", { key: "Escape" });
    expect(fakeDoc.querySelector("#tubeshelf-classify-popover")).toBeNull();

    // Navigating to "other" route cleans up inline controls
    fakeWin.emitNavigateFinish("/");
    expect(fakeDoc.querySelector("#tubeshelf-inline-controls")).toBeNull();

    // Navigating to a channel page mounts beside ytFlexibleActionsViewModelAction
    watchFlexy.remove();
    const browse = new FakeElement("ytd-browse");
    browse.setAttribute("page-subtype", "channels");
    const pageHeader = new FakeElement("yt-page-header-renderer");
    const actionWrap = new FakeElement("div");
    actionWrap.className = "ytFlexibleActionsViewModelAction";
    const subVm = new FakeElement("yt-subscribe-button-view-model");
    actionWrap.appendChild(subVm);
    const actionsContainer = new FakeElement("div");
    actionsContainer.appendChild(actionWrap);
    pageHeader.appendChild(actionsContainer);
    browse.appendChild(pageHeader);
    fakeDoc.body.appendChild(browse);

    fakeWin.emitNavigateFinish("/@devtwo/videos");
    expect(actionsContainer.children.map((c) => c.id || c.className)).toEqual([
      "ytFlexibleActionsViewModelAction",
      "tubeshelf-inline-controls",
    ]);
    expect(
      fakeDoc.querySelector(".ts-inline-classify-label")?.textContent,
    ).toBe("분류 (1)");

    inline.dispose();
    store.dispose();
  });

  it("renders 오늘 +N badges on sidebar channels and categories and updates on RSS cache changes", async () => {
    const { fakeDoc, doc, win } = createFakeDomEnv("/");
    const guide = new FakeElement("ytd-guide-renderer");
    const sections = new FakeElement("div");
    sections.id = "sections";
    const subsSection = new FakeElement("ytd-guide-section-renderer");
    const subsLink = new FakeElement("a");
    subsLink.href = "/feed/subscriptions";
    subsSection.appendChild(subsLink);
    sections.appendChild(subsSection);
    guide.appendChild(sections);
    fakeDoc.body.appendChild(guide);

    let state = createSampleState();
    const catId = state.categories[0]?.id ?? "";
    const trackRes = toggleCategoryRssTrack(state, catId, true);
    if (trackRes.ok) state = trackRes.value;

    const store = createContentStateStore({
      fetchState: async () => state,
      addStorageListener: () => {},
      removeStorageListener: () => {},
    });
    await store.start();

    const storageHandlers: Array<
      (
        changes: Record<string, { newValue?: unknown }>,
        areaName: string,
      ) => void
    > = [];

    const initialSummary: KstTodaySummary = {
      kstDate: "2026-12-07",
      fetchedAt: "2026-12-07T02:00:00.000Z",
      channelCounts: { UC_fav_001: 2, UC_cat_002: 1 },
      categoryCounts: { [catId]: 1 },
      trackedChannelIds: ["UC_fav_001", "UC_cat_002"],
      videos: [],
      failedChannelCount: 0,
    };

    const sidebar = createSidebarController({
      stateStore: store,
      doc,
      win,
      fetchTodaySummary: async () => initialSummary,
      addStorageListener: (handler) => {
        storageHandlers.push(handler);
      },
      removeStorageListener: (handler) => {
        const idx = storageHandlers.indexOf(handler);
        if (idx >= 0) storageHandlers.splice(idx, 1);
      },
    });
    sidebar.start();
    await new Promise((r) => setTimeout(r, 0));

    const sidebarEl = fakeDoc.querySelector(`#${SIDEBAR_ROOT_ID}`);
    const badges = sidebarEl?.querySelectorAll(".ts-today-badge") ?? [];
    expect(badges.map((b) => b.textContent)).toEqual(["오늘 +2", "오늘 +1"]);

    // Expand category to verify nested channel badge
    sidebarEl?.querySelector(".ts-sidebar-cat-btn")?.click();
    const expandedBadges = sidebarEl?.querySelectorAll(".ts-today-badge") ?? [];
    expect(expandedBadges.map((b) => b.textContent)).toEqual([
      "오늘 +2",
      "오늘 +1",
      "오늘 +1",
    ]);

    // Storage change for tubeshelfRssCache recalculates badges dynamically
    const nowIso = new Date().toISOString();
    for (const handler of storageHandlers) {
      handler(
        {
          [RSS_CACHE_STORAGE_KEY]: {
            newValue: {
              entries: {
                UC_fav_001: {
                  channelId: "UC_fav_001",
                  fetchedAt: nowIso,
                  videos: [
                    {
                      videoId: "vidLive0001",
                      channelId: "UC_fav_001",
                      title: "Live Update",
                      url: "https://www.youtube.com/watch?v=vidLive0001",
                      publishedAt: nowIso,
                      isShort: false,
                    },
                  ],
                },
              },
            },
          },
        },
        "local",
      );
    }

    const updatedBadges = sidebarEl?.querySelectorAll(".ts-today-badge") ?? [];
    expect(updatedBadges.map((b) => b.textContent)).toEqual(["오늘 +1"]);

    sidebar.dispose();
    store.dispose();
  });
});
