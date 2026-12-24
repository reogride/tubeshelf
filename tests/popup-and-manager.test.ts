import { afterEach, describe, expect, it, vi } from "vitest";
import { createBackgroundCoordinator } from "../src/background/coordinator";
import { createBackgroundStore } from "../src/background/storage-store";
import {
  areAllIdsSelected,
  countSelectedVisible,
  createDefaultState,
  pruneSelectionSet,
  toggleAllVisibleSelection,
} from "../src/domain";
import { createManagerController } from "../src/manager";
import { createPopupController } from "../src/popup";
import {
  createInitialPopupUiState,
  reconcilePopupUiState,
} from "../src/popup/state";
import {
  type BackgroundRuntimePort,
  createInMemoryStorageArea,
  createTubeShelfStateStore,
  type ExtensionTabInfo,
  formatSyncTriggerNotice,
  type RuntimeTransport,
  STATE_STORAGE_KEY,
  type StorageAreaPort,
  type StorageChangedHandler,
  type StorageChangeRecord,
  t,
} from "../src/shared";
import type { ToastController } from "../src/ui";

const CH_ALPHA = "UC1111111111111111111111";
const CH_BETA = "UC2222222222222222222222";
const CH_OFFSCREEN = "UC3333333333333333333333";

interface FakeEvent {
  type: string;
  target: FakeElement | null;
  key?: string;
  defaultPrevented: boolean;
  stopped: boolean;
  preventDefault: () => void;
  stopPropagation: () => void;
}

class FakeNode {
  parentElement: FakeElement | null = null;
  protected ownText = "";

  get textContent(): string | null {
    return this.ownText;
  }

  set textContent(value: string | null) {
    this.ownText = value ?? "";
  }

  get nextSibling(): FakeNode | null {
    if (!this.parentElement) return null;
    const idx = this.parentElement.childNodes.indexOf(this);
    if (idx < 0) return null;
    return this.parentElement.childNodes[idx + 1] ?? null;
  }

  remove(): void {
    if (!this.parentElement) return;
    this.parentElement.childNodes = this.parentElement.childNodes.filter(
      (child) => child !== this,
    );
    this.parentElement = null;
  }
}

class FakeClassList {
  private readonly tokens = new Set<string>();
  private readonly owner: FakeElement;

  constructor(owner: FakeElement) {
    this.owner = owner;
  }

  setFromString(value: string): void {
    this.tokens.clear();
    for (const token of value.split(/\s+/)) {
      if (token.length > 0) {
        this.tokens.add(token);
      }
    }
  }

  add(...names: string[]): void {
    for (const name of names) {
      if (name.length > 0) {
        this.tokens.add(name);
      }
    }
    this.sync();
  }

  remove(...names: string[]): void {
    for (const name of names) {
      this.tokens.delete(name);
    }
    this.sync();
  }

  contains(name: string): boolean {
    return this.tokens.has(name);
  }

  toggle(name: string, force?: boolean): boolean {
    const shouldAdd = force ?? !this.tokens.has(name);
    if (shouldAdd) {
      this.tokens.add(name);
    } else {
      this.tokens.delete(name);
    }
    this.sync();
    return shouldAdd;
  }

  private sync(): void {
    this.owner.syncClassNameFromSet(this.tokens);
  }
}

class FakeStyle {
  [key: string]: unknown;

  setProperty(name: string, value: string): void {
    this[name] = value;
  }

  removeProperty(name: string): void {
    delete this[name];
  }
}

class FakeElement extends FakeNode {
  tagName: string;
  id = "";
  type = "";
  value = "";
  accept = "";
  files?: Array<{ name?: string; text: () => Promise<string> }>;
  placeholder = "";
  title = "";
  href = "";
  target = "";
  rel = "";
  src = "";
  alt = "";
  width = 0;
  height = 0;
  lang = "";
  disabled = false;
  hidden = false;
  checked = false;
  selected = false;
  readOnly = false;
  tabIndex = 0;
  style = new FakeStyle();
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  childNodes: FakeNode[] = [];
  listeners = new Map<string, Array<(event: FakeEvent) => void>>();
  readonly classList: FakeClassList;
  private rawClassName = "";

  constructor(tagName: string) {
    super();
    this.tagName = tagName.toUpperCase();
    this.classList = new FakeClassList(this);
  }

  get className(): string {
    return this.rawClassName;
  }

  set className(value: string) {
    this.rawClassName = value;
    this.classList.setFromString(value);
  }

  syncClassNameFromSet(tokens: ReadonlySet<string>): void {
    this.rawClassName = Array.from(tokens).join(" ");
  }

  override get textContent(): string {
    if (this.childNodes.length === 0) {
      return this.ownText;
    }
    return this.childNodes.map((child) => child.textContent ?? "").join("");
  }

  override set textContent(value: string | null) {
    this.childNodes = [];
    this.ownText = value ?? "";
  }

  get children(): FakeElement[] {
    return this.childNodes.filter(
      (node): node is FakeElement => node instanceof FakeElement,
    );
  }

  get firstChild(): FakeNode | null {
    return this.childNodes[0] ?? null;
  }

  appendChild<T extends FakeNode>(node: T): T {
    if (node instanceof FakeFragment) {
      for (const child of [...node.childNodes]) {
        this.appendChild(child);
      }
      node.childNodes = [];
      return node;
    }
    node.remove();
    node.parentElement = this;
    this.childNodes.push(node);
    return node;
  }

  append(...nodes: Array<FakeNode | string>): void {
    for (const item of nodes) {
      if (typeof item === "string") {
        const text = new FakeNode();
        text.textContent = item;
        this.appendChild(text);
      } else {
        this.appendChild(item);
      }
    }
  }

  prepend(...nodes: Array<FakeNode | string>): void {
    for (let i = nodes.length - 1; i >= 0; i -= 1) {
      const item = nodes[i];
      if (item === undefined) continue;
      let node: FakeNode;
      if (typeof item === "string") {
        const textNode = new FakeNode();
        textNode.textContent = item;
        node = textNode;
      } else {
        node = item;
      }
      node.remove();
      node.parentElement = this;
      this.childNodes.unshift(node);
    }
  }

  removeChild<T extends FakeNode>(node: T): T {
    if (node.parentElement === this) {
      node.remove();
    }
    return node;
  }

  replaceChildren(...nodes: Array<FakeNode | string>): void {
    for (const child of [...this.childNodes]) {
      child.parentElement = null;
    }
    this.childNodes = [];
    this.ownText = "";
    this.append(...nodes);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === "id") {
      this.id = value;
    }
    if (name === "class") {
      this.className = value;
    }
  }

  getAttribute(name: string): string | null {
    if (name === "id" && this.id) return this.id;
    return this.attributes.get(name) ?? null;
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
    if (name === "id") {
      this.id = "";
    }
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  addEventListener(type: string, listener: (event: FakeEvent) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  removeEventListener(
    type: string,
    listener: (event: FakeEvent) => void,
  ): void {
    const list = this.listeners.get(type);
    if (!list) return;
    this.listeners.set(
      type,
      list.filter((fn) => fn !== listener),
    );
  }

  dispatchEvent(event: Partial<FakeEvent> & { type: string }): boolean {
    const fullEvent: FakeEvent = {
      type: event.type,
      target: event.target ?? this,
      key: event.key,
      defaultPrevented: false,
      stopped: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopPropagation() {
        this.stopped = true;
      },
    };
    for (const listener of this.listeners.get(event.type) ?? []) {
      listener(fullEvent);
    }
    return !fullEvent.defaultPrevented;
  }

  click(): void {
    if (this.disabled) return;
    this.dispatchEvent({ type: "click", target: this });
  }

  focus(): void {}
  blur(): void {}

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  querySelectorAll(selector: string): FakeElement[] {
    const selectors = selector
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    const out: FakeElement[] = [];
    const seen = new Set<FakeElement>();
    const visit = (node: FakeElement): void => {
      for (const child of node.children) {
        if (
          selectors.some((part) => matchesSimpleSelector(child, part)) &&
          !seen.has(child)
        ) {
          seen.add(child);
          out.push(child);
        }
        visit(child);
      }
    };
    visit(this);
    return out;
  }
}

class FakeFragment extends FakeElement {
  constructor() {
    super("#fragment");
  }
}

function matchesSimpleSelector(el: FakeElement, selector: string): boolean {
  let rest = selector.trim();
  if (rest.startsWith("#")) {
    return el.id === rest.slice(1);
  }
  const attrMatch = rest.match(/\[([^\]=]+)(?:="([^"]*)")?\]$/);
  let attrName: string | null = null;
  let attrValue: string | undefined;
  if (attrMatch) {
    attrName = attrMatch[1] ?? null;
    attrValue = attrMatch[2];
    rest = rest.slice(0, attrMatch.index);
  }
  const parts = rest.split(".");
  const tagPart = parts[0] ?? "";
  const classParts = parts.slice(1).filter((p) => p.length > 0);

  if (tagPart.length > 0 && el.tagName !== tagPart.toUpperCase()) {
    return false;
  }
  for (const cls of classParts) {
    if (!el.classList.contains(cls)) {
      return false;
    }
  }
  if (attrName !== null) {
    const actual = el.getAttribute(attrName);
    if (actual === null) return false;
    if (attrValue !== undefined && actual !== attrValue) return false;
  }
  return true;
}

function createFakeDomEnvironment(initialSearch = ""): {
  doc: Document;
  win: Window;
  root: FakeElement;
  replacedUrls: string[];
} {
  const documentElement = new FakeElement("html");
  const body = new FakeElement("body");
  const root = new FakeElement("div");
  root.id = "app";
  body.appendChild(root);
  documentElement.appendChild(body);

  const docListeners = new Map<string, Array<(event: FakeEvent) => void>>();

  const docObj = {
    title: "",
    documentElement,
    body,
    createElement: (tag: string) => new FakeElement(tag),
    createElementNS: (_ns: string, tag: string) => new FakeElement(tag),
    createTextNode: (text: string) => {
      const node = new FakeNode();
      node.textContent = text;
      return node;
    },
    createDocumentFragment: () => new FakeFragment(),
    getElementById: (id: string) => {
      if (id === "app") return root;
      return body.querySelector(`#${id}`);
    },
    querySelector: (sel: string) => documentElement.querySelector(sel),
    querySelectorAll: (sel: string) => documentElement.querySelectorAll(sel),
    addEventListener: (type: string, fn: (event: FakeEvent) => void) => {
      const list = docListeners.get(type) ?? [];
      list.push(fn);
      docListeners.set(type, list);
    },
    removeEventListener: (type: string, fn: (event: FakeEvent) => void) => {
      const list = docListeners.get(type);
      if (!list) return;
      docListeners.set(
        type,
        list.filter((item) => item !== fn),
      );
    },
  };

  const replacedUrls: string[] = [];
  const winListeners = new Map<string, Array<(event: unknown) => void>>();
  const winObj = {
    location: { pathname: "/manager/index.html", search: initialSearch },
    history: {
      replaceState: (
        _data: unknown,
        _unused: string,
        url?: string | URL | null,
      ) => {
        if (url !== undefined && url !== null) {
          replacedUrls.push(String(url));
        }
      },
    },
    matchMedia: () => ({ matches: false }),
    addEventListener: (type: string, fn: (event: unknown) => void) => {
      const list = winListeners.get(type) ?? [];
      list.push(fn);
      winListeners.set(type, list);
    },
    removeEventListener: (type: string, fn: (event: unknown) => void) => {
      const list = winListeners.get(type);
      if (!list) return;
      winListeners.set(
        type,
        list.filter((item) => item !== fn),
      );
    },
  };

  const doc = docObj as unknown as Document;
  const win = winObj as unknown as Window;
  vi.stubGlobal("document", doc);
  vi.stubGlobal("window", win);

  return { doc, win, root, replacedUrls };
}

function createInMemoryUiHarness(initialTabs: ExtensionTabInfo[] = []): {
  localStorage: StorageAreaPort;
  coordinator: ReturnType<typeof createBackgroundCoordinator>;
  transport: RuntimeTransport;
  stateStore: ReturnType<typeof createTubeShelfStateStore>;
  tabs: ExtensionTabInfo[];
  openedTabs: string[];
  toasts: string[];
  toast: ToastController;
  setTabMessageHandler: (
    handler: (tabId: number, message: unknown) => unknown,
  ) => void;
} {
  const rawLocal = createInMemoryStorageArea();
  const storageListeners = new Set<StorageChangedHandler>();
  const local: StorageAreaPort = {
    get: (key) => rawLocal.get(key),
    async set(items) {
      await rawLocal.set(items);
      const changes: StorageChangeRecord = {};
      for (const [key, value] of Object.entries(items)) {
        changes[key] = { newValue: value };
      }
      for (const listener of storageListeners) {
        listener(changes, "local");
      }
    },
  };

  const session = createInMemoryStorageArea();
  const tabs: ExtensionTabInfo[] = initialTabs.map((tab) => ({ ...tab }));
  const openedTabs: string[] = [];
  let nextTabId = 200;
  let tabMessageHandler: (tabId: number, message: unknown) => unknown = () =>
    undefined;

  const runtime: BackgroundRuntimePort = {
    storage: { local, session },
    runtime: {
      getURL: (p: string) => `moz-extension://test-uuid/${p}`,
      onInstalled: () => {},
      onMessage: () => () => {},
    },
    tabs: {
      async query(queryInfo) {
        if (queryInfo.url?.endsWith("*")) {
          const prefix = queryInfo.url.slice(0, -1);
          return tabs.filter((tab) => tab.url?.startsWith(prefix));
        }
        if (queryInfo.active) {
          return tabs.slice(0, 1);
        }
        return [...tabs];
      },
      async update(tabId, props) {
        const target = tabs.find((tab) => tab.id === tabId);
        if (target && props.url !== undefined) {
          target.url = props.url;
        }
        return target;
      },
      async create(props) {
        if (props.url) {
          openedTabs.push(props.url);
        }
        const created: ExtensionTabInfo = {
          id: nextTabId,
          url: props.url,
          windowId: 1,
        };
        nextTabId += 1;
        tabs.unshift(created);
        return created;
      },
      async sendMessage(tabId, message) {
        return tabMessageHandler(tabId, message);
      },
      onUpdated: () => () => {},
      onRemoved: () => () => {},
    },
    windows: {
      async update() {},
    },
    commands: {
      onCommand: () => () => {},
    },
  };

  const store = createBackgroundStore({ local, session });
  const coordinator = createBackgroundCoordinator({ runtime, store });
  const transport: RuntimeTransport = (message) =>
    coordinator.handleMessage(message);

  const stateStore = createTubeShelfStateStore({
    transport,
    addStorageListener: (listener) => {
      storageListeners.add(listener);
    },
    removeStorageListener: (listener) => {
      storageListeners.delete(listener);
    },
  });

  const toasts: string[] = [];
  const toast: ToastController = {
    show(message) {
      toasts.push(message);
    },
    showProgress(message) {
      toasts.push(message);
    },
    updateProgress() {},
    complete(message) {
      toasts.push(message);
    },
    dismiss() {},
  };

  return {
    localStorage: local,
    coordinator,
    transport,
    stateStore,
    tabs,
    openedTabs,
    toasts,
    toast,
    setTabMessageHandler: (handler) => {
      tabMessageHandler = handler;
    },
  };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("domain selection helpers", () => {
  it("prunes invalid IDs and toggles only visible selection IDs", () => {
    const selected = new Set([CH_ALPHA, CH_OFFSCREEN, "ch-deleted"]);
    pruneSelectionSet(selected, new Set([CH_ALPHA, CH_BETA, CH_OFFSCREEN]));
    expect([...selected]).toEqual([CH_ALPHA, CH_OFFSCREEN]);

    expect(areAllIdsSelected(selected, [])).toBe(false);
    expect(areAllIdsSelected(selected, [CH_ALPHA, CH_BETA])).toBe(false);
    expect(countSelectedVisible(selected, [CH_ALPHA, CH_BETA])).toBe(1);

    expect(toggleAllVisibleSelection(selected, [CH_ALPHA, CH_BETA])).toBe(true);
    expect(areAllIdsSelected(selected, [CH_ALPHA, CH_BETA])).toBe(true);
    expect(countSelectedVisible(selected, [CH_ALPHA, CH_BETA])).toBe(2);

    expect(toggleAllVisibleSelection(selected, [CH_ALPHA, CH_BETA])).toBe(
      false,
    );
    expect([...selected]).toEqual([CH_OFFSCREEN]);
  });
});

describe("reconcilePopupUiState", () => {
  it("selects valid defaults and clears stale category/channel IDs", () => {
    const state = createDefaultState();
    state.categories = [
      {
        id: "cat-1",
        name: "Music",
        color: "#065FD4",
        order: 0,
        trackRssToday: false,
      },
      {
        id: "cat-2",
        name: "Tech",
        color: "#CC0000",
        order: 1,
        trackRssToday: true,
      },
    ];
    state.channels = [
      {
        id: CH_ALPHA,
        name: "Channel One",
        handle: "@one",
        url: `https://www.youtube.com/channel/${CH_ALPHA}`,
        avatarUrl: "",
        categoryIds: ["cat-1"],
        favorite: false,
        addedAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ];

    const uiState = createInitialPopupUiState();
    uiState.editingCategoryId = "cat-deleted";
    uiState.confirmDeleteCategoryId = "cat-deleted";
    uiState.bulkPickerCategoryId = "cat-deleted";
    uiState.bulkPickerSelectedIds = new Set([CH_ALPHA, "ch-deleted"]);
    uiState.uncatSelectedIds = new Set([CH_ALPHA, "ch-deleted"]);
    uiState.expandedCategoryIds = new Set(["cat-1", "cat-deleted"]);
    uiState.uncatBulkTargetCategoryId = "cat-deleted";
    uiState.todaySelectedCategoryId = "cat-deleted";

    reconcilePopupUiState(uiState, state);

    expect(uiState.editingCategoryId).toBeNull();
    expect(uiState.confirmDeleteCategoryId).toBeNull();
    expect(uiState.bulkPickerCategoryId).toBeNull();
    expect([...uiState.bulkPickerSelectedIds]).toEqual([]);
    expect([...uiState.uncatSelectedIds]).toEqual([CH_ALPHA]);
    expect([...uiState.expandedCategoryIds]).toEqual(["cat-1"]);
    expect(uiState.uncatBulkTargetCategoryId).toBe("cat-1");
    expect(uiState.todaySelectedCategoryId).toBe("cat-2");
  });
});

describe("PopupController integration", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("loads state, creates categories, defers external updates during inline edit, collects page links, opens manager settings, and triggers sync", async () => {
    const { doc, win, root } = createFakeDomEnvironment();
    const harness = createInMemoryUiHarness([
      {
        id: 77,
        url: "https://www.youtube.com/results?search_query=tubeshelf",
        title: "tubeshelf - YouTube",
        windowId: 1,
      },
    ]);

    const initialState = createDefaultState();
    initialState.channels = [
      {
        id: CH_ALPHA,
        name: "Alpha Channel",
        handle: "@alpha",
        url: `https://www.youtube.com/channel/${CH_ALPHA}`,
        avatarUrl: "",
        categoryIds: [],
        favorite: false,
        addedAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ];
    await harness.localStorage.set({
      [STATE_STORAGE_KEY]: initialState,
    });

    harness.setTabMessageHandler((_tabId, message) => {
      if (
        typeof message === "object" &&
        message !== null &&
        (message as { type?: string }).type === "TUBESHELF_COLLECT_PAGE_VIDEOS"
      ) {
        return {
          ok: true,
          type: "TUBESHELF_COLLECT_PAGE_VIDEOS",
          snapshot: {
            pageKind: "results",
            pageUrl: "https://www.youtube.com/results?search_query=tubeshelf",
            pageTitle: "tubeshelf - YouTube",
            videos: [
              {
                videoId: "dQw4w9WgXcQ",
                title: "First Video",
                url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                channelName: "Alpha Channel",
                isShort: false,
                isAd: false,
                isLive: false,
              },
            ],
            isAutoLoading: false,
            autoLoadTarget: null,
          },
        };
      }
      return undefined;
    });

    const copiedTexts: string[] = [];
    const controller = createPopupController({
      root: root as unknown as HTMLElement,
      doc,
      win,
      transport: harness.transport,
      stateStore: harness.stateStore,
      toast: harness.toast,
      copyText: async (text) => {
        copiedTexts.push(text);
        return true;
      },
      openTab: async (url) => {
        harness.openedTabs.push(url);
      },
    });

    await controller.start();

    const statsText = root.querySelector(".ts-footer-stats")?.textContent;
    expect(statsText).toBe(t("popupFooterStats", [1, 1]));

    // Switch to Categories tab and create a new category
    const tabs = root.querySelectorAll(".ts-tab-btn");
    const categoriesTabBtn = tabs[1];
    categoriesTabBtn?.click();

    const bodyEl = root.querySelector(".ts-body");
    const createCard = bodyEl?.querySelector(".ts-card");
    const categoryInput = createCard?.querySelector(".ts-input") ?? null;
    const addCategoryBtn = createCard?.querySelector(".ts-btn-primary") ?? null;
    expect(categoryInput).not.toBeNull();
    expect(addCategoryBtn).not.toBeNull();
    if (categoryInput && addCategoryBtn) {
      categoryInput.value = "Dev Talks";
      addCategoryBtn.click();
      await flushMicrotasks();
    }

    const afterCreateResp = await harness.coordinator.handleMessage({
      type: "TUBESHELF_GET_STATE",
    });
    expect(afterCreateResp.ok).toBe(true);
    if (afterCreateResp.ok && "state" in afterCreateResp) {
      expect(afterCreateResp.state.categories.map((c) => c.name)).toEqual([
        "Dev Talks",
      ]);
    }

    // While inline-editing a category name, external storage updates do not wipe DOM
    const renameBtn = root.querySelector(
      `[aria-label="${t("popupEditCategoryAria", "Dev Talks")}"]`,
    );
    expect(renameBtn).not.toBeNull();
    renameBtn?.click();

    const uiState = controller.getUiState();
    expect(uiState.editingCategoryId).not.toBeNull();

    const editInputBefore = root
      .querySelector(".ts-cat-edit-box")
      ?.querySelector(".ts-input");
    expect(editInputBefore).not.toBeNull();

    const updatedState = createDefaultState();
    updatedState.channels = initialState.channels;
    updatedState.categories = [
      ...(afterCreateResp.ok && "state" in afterCreateResp
        ? afterCreateResp.state.categories
        : []),
    ];
    await harness.localStorage.set({
      [STATE_STORAGE_KEY]: updatedState,
    });
    await flushMicrotasks();

    // Deferred re-render preserves the live rename input node while editingCategoryId !== null
    const editInputAfter = root
      .querySelector(".ts-cat-edit-box")
      ?.querySelector(".ts-input");
    expect(editInputAfter).toBe(editInputBefore);

    // Cancel rename cleanly via the Cancel button inside ts-cat-edit-box
    const cancelEditBtn = root
      .querySelector(".ts-cat-edit-box")
      ?.querySelectorAll(".ts-btn")[1];
    cancelEditBtn?.click();
    expect(controller.getUiState().editingCategoryId).toBeNull();

    // Switch to Link Collector tab and copy collected video link
    const linkTabBtn = root.querySelectorAll(".ts-tab-btn")[2];
    linkTabBtn?.click();
    await flushMicrotasks();

    const copyBtn = root
      .querySelector(".ts-preset-grid")
      ?.querySelector(".ts-btn-primary");
    expect(copyBtn).not.toBeNull();
    copyBtn?.click();
    await flushMicrotasks();

    expect(copiedTexts.length).toBe(1);
    expect(copiedTexts[0]).toContain(
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    );

    // Clicking settings button opens Manager directly at ?view=settings
    const settingsBtn = root.querySelector(
      `[aria-label="${t("popupSettingsTitle")}"]`,
    );
    expect(settingsBtn).not.toBeNull();
    settingsBtn?.click();
    await flushMicrotasks();

    expect(harness.openedTabs).toContain(
      "moz-extension://test-uuid/manager/index.html?view=settings",
    );

    // Clicking sync button updates status banner with sync notice
    const footerSyncBtn = root
      .querySelector(".ts-footer")
      ?.querySelector(".ts-btn");
    expect(footerSyncBtn).not.toBeNull();
    footerSyncBtn?.click();
    await flushMicrotasks();

    const statusBanner = root.querySelector(".ts-status");
    expect(statusBanner?.hidden).toBe(false);
    expect(statusBanner?.textContent).toBe(
      formatSyncTriggerNotice({
        status: "opened_channels_page",
        tabId: 201,
      }).message,
    );

    controller.dispose();
  });
});

describe("ManagerController integration", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders sidebar counts, bulk-assigns categories and favorites, and handles sync button notice", async () => {
    const { doc, win, root } = createFakeDomEnvironment();
    const harness = createInMemoryUiHarness();

    const seeded = createDefaultState();
    seeded.categories = [
      {
        id: "cat-tech",
        name: "Tech",
        color: "#065FD4",
        order: 0,
        trackRssToday: false,
      },
    ];
    seeded.channels = [
      {
        id: CH_ALPHA,
        name: "Channel One",
        handle: "@one",
        url: `https://www.youtube.com/channel/${CH_ALPHA}`,
        avatarUrl: "",
        categoryIds: [],
        favorite: false,
        addedAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      {
        id: CH_BETA,
        name: "Channel Two",
        handle: "@two",
        url: `https://www.youtube.com/channel/${CH_BETA}`,
        avatarUrl: "",
        categoryIds: [],
        favorite: false,
        addedAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ];
    await harness.localStorage.set({
      [STATE_STORAGE_KEY]: seeded,
    });

    const controller = createManagerController({
      root: root as unknown as HTMLElement,
      doc,
      win,
      transport: harness.transport,
      stateStore: harness.stateStore,
      toast: harness.toast,
    });

    await controller.start();

    const navCounts = root.querySelectorAll(".ts-mgr-nav-count");
    expect(navCounts[0]?.textContent).toBe("2");
    expect(navCounts[1]?.textContent).toBe("2");
    expect(navCounts[2]?.textContent).toBe("0");

    // Select all visible channels via toolbar button
    const toolbar = root.querySelector(".ts-mgr-toolbar-controls");
    const selectAllBtn = toolbar?.querySelectorAll(".ts-btn")[0];
    expect(selectAllBtn).not.toBeUndefined();
    selectAllBtn?.click();

    const bulkBar = root.querySelector(".ts-mgr-bulk-bar");
    expect(bulkBar?.hidden).toBe(false);

    // Bulk add category and bulk add favorite
    const bulkActions = root.querySelector(".ts-mgr-bulk-actions");
    const addCatBtn = bulkActions?.querySelectorAll(".ts-btn")[0];
    addCatBtn?.click();
    await flushMicrotasks();

    // Re-select visible channels and mark them favorites
    selectAllBtn?.click();
    const favAddBtn = bulkActions?.querySelectorAll(".ts-btn")[2];
    favAddBtn?.click();
    await flushMicrotasks();

    const finalResp = await harness.coordinator.handleMessage({
      type: "TUBESHELF_GET_STATE",
    });
    expect(finalResp.ok).toBe(true);
    if (finalResp.ok && "state" in finalResp) {
      expect(finalResp.state.channels.every((ch) => ch.favorite)).toBe(true);
      expect(
        finalResp.state.channels.every((ch) =>
          ch.categoryIds.includes("cat-tech"),
        ),
      ).toBe(true);
    }

    // Trigger sync button with no YouTube tabs open -> opens channels tab and shows notice
    const syncBtn = root
      .querySelector(".ts-mgr-brand-row")
      ?.querySelector(".ts-btn");
    syncBtn?.click();
    await flushMicrotasks();

    const expectedNotice = formatSyncTriggerNotice({
      status: "opened_channels_page",
      tabId: 200,
    }).message;
    expect(harness.toasts).toContain(expectedNotice);

    controller.dispose();
  });

  it("opens ?view=settings with 3 cards, imports overwrite & merge backups, exports JSON, manages logs, and switches back to channels", async () => {
    const { doc, win, root, replacedUrls } =
      createFakeDomEnvironment("?view=settings");
    const harness = createInMemoryUiHarness();

    const seeded = createDefaultState();
    seeded.channels = [
      {
        id: CH_ALPHA,
        name: "Old Alpha",
        handle: "@oldalpha",
        url: `https://www.youtube.com/channel/${CH_ALPHA}`,
        avatarUrl: "",
        categoryIds: [],
        favorite: false,
        addedAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ];
    await harness.localStorage.set({
      [STATE_STORAGE_KEY]: seeded,
    });

    const downloads: Array<{
      content: string;
      mimeType: string;
      filename: string;
    }> = [];

    const controller = createManagerController({
      root: root as unknown as HTMLElement,
      doc,
      win,
      transport: harness.transport,
      stateStore: harness.stateStore,
      toast: harness.toast,
      now: () => new Date("2026-12-24T03:00:00.000Z"),
      downloadFile: (content, mimeType, filename) => {
        downloads.push({ content, mimeType, filename });
      },
    });

    await controller.start();

    // Settings view hides channel toolbar/count and renders all 3 cards
    const toolbar = root.querySelector(".ts-mgr-toolbar-controls");
    const viewCount = root.querySelector(".ts-mgr-view-count");
    expect(toolbar?.hidden).toBe(true);
    expect(viewCount?.hidden).toBe(true);
    expect(root.querySelectorAll(".ts-mgr-settings-card")).toHaveLength(3);

    // Import overwrite backup JSON via #ts-import-mode + #ts-import-file
    const modeSelect = root.querySelector("#ts-import-mode");
    const fileInput = root.querySelector("#ts-import-file");
    expect(modeSelect).not.toBeNull();
    expect(fileInput).not.toBeNull();
    expect(fileInput?.tabIndex).toBe(-1);
    expect(fileInput?.getAttribute("aria-hidden")).toBe("true");

    const overwriteBackup = {
      schemaVersion: 1,
      channels: [
        {
          id: CH_BETA,
          name: "Imported Beta",
          handle: "@beta",
          url: `https://www.youtube.com/channel/${CH_BETA}`,
          avatarUrl: "",
          favorite: true,
          categoryIds: ["cat_1"],
          addedAt: "2026-12-08T00:00:00.000Z",
          updatedAt: "2026-12-08T00:00:00.000Z",
        },
        {
          id: CH_OFFSCREEN,
          name: "Imported Gamma",
          handle: "@gamma",
          url: `https://www.youtube.com/channel/${CH_OFFSCREEN}`,
          avatarUrl: "",
          favorite: false,
          categoryIds: [],
          addedAt: "2026-12-08T00:00:00.000Z",
          updatedAt: "2026-12-08T00:00:00.000Z",
        },
      ],
      categories: [
        {
          id: "cat_1",
          name: "Imported Cat",
          color: "#3EA6FF",
          order: 0,
          trackRssToday: false,
        },
      ],
      preferences: {
        logLevel: "INFO",
        excludeShortsByDefault: true,
        lastSyncedAt: "2026-12-08T13:26:03.099Z",
      },
    };

    if (modeSelect && fileInput) {
      modeSelect.value = "overwrite";
      fileInput.files = [
        {
          name: "backup-overwrite.json",
          text: async () => JSON.stringify(overwriteBackup),
        },
      ];
      fileInput.dispatchEvent({ type: "change" });
      await flushMicrotasks();
      expect(fileInput.value).toBe("");
    }

    const afterOverwrite = await harness.coordinator.handleMessage({
      type: "TUBESHELF_GET_STATE",
    });
    expect(afterOverwrite.ok).toBe(true);
    if (afterOverwrite.ok && "state" in afterOverwrite) {
      expect(afterOverwrite.state.channels.map((ch) => ch.id)).toEqual([
        CH_BETA,
        CH_OFFSCREEN,
      ]);
      expect(afterOverwrite.state.categories.map((c) => c.name)).toEqual([
        "Imported Cat",
      ]);
    }

    const navCounts = root.querySelectorAll(".ts-mgr-nav-count");
    expect(navCounts[0]?.textContent).toBe("2");
    expect(navCounts[1]?.textContent).toBe("1");
    expect(navCounts[2]?.textContent).toBe("1");

    const statusBanner = root.querySelector(".ts-mgr-status");
    expect(statusBanner?.hidden).toBe(false);
    expect(statusBanner?.textContent).toBe(
      t("popupBackupImported", [t("popupImportModeOverwrite"), 2, 2, 0]),
    );

    // Import merge backup JSON
    const mergeBackup = {
      ...overwriteBackup,
      channels: [
        {
          id: CH_ALPHA,
          name: "Merged Alpha",
          handle: "@mergedalpha",
          url: `https://www.youtube.com/channel/${CH_ALPHA}`,
          avatarUrl: "",
          favorite: false,
          categoryIds: [],
          addedAt: "2026-12-09T00:00:00.000Z",
          updatedAt: "2026-12-09T00:00:00.000Z",
        },
      ],
    };
    if (modeSelect && fileInput) {
      modeSelect.value = "merge";
      fileInput.files = [
        {
          name: "backup-merge.json",
          text: async () => JSON.stringify(mergeBackup),
        },
      ];
      fileInput.dispatchEvent({ type: "change" });
      await flushMicrotasks();
    }

    expect(root.querySelectorAll(".ts-mgr-nav-count")[0]?.textContent).toBe(
      "3",
    );
    expect(statusBanner?.textContent).toBe(
      t("popupBackupImported", [t("popupImportModeMerge"), 3, 1, 2]),
    );

    // Export JSON backup
    const backupButtons = root
      .querySelectorAll(".ts-mgr-settings-card")[1]
      ?.querySelectorAll(".ts-btn");
    backupButtons?.[0]?.click();
    await flushMicrotasks();
    expect(downloads[0]?.mimeType).toBe("application/json");
    expect(downloads[0]?.filename).toMatch(
      /^tubeshelf-backup-\d{4}-\d{2}-\d{2}\.json$/,
    );

    // Change log level, download logs, and clear logs
    const logSelect = root.querySelector("#ts-log-level");
    if (logSelect) {
      logSelect.value = "DEBUG";
      logSelect.dispatchEvent({ type: "change" });
      await flushMicrotasks();
    }
    const logStateResp = await harness.coordinator.handleMessage({
      type: "TUBESHELF_GET_STATE",
    });
    expect(logStateResp.ok).toBe(true);
    if (logStateResp.ok && "state" in logStateResp) {
      expect(logStateResp.state.preferences.logLevel).toBe("DEBUG");
    }

    const logButtons = root
      .querySelectorAll(".ts-mgr-settings-card")[2]
      ?.querySelectorAll(".ts-btn");
    logButtons?.[0]?.click();
    await flushMicrotasks();
    expect(downloads[1]?.mimeType).toBe("text/plain;charset=utf-8");
    expect(downloads[1]?.filename).toBe("tubeshelf-logs-2026-12-24.log");

    logButtons?.[1]?.click();
    await flushMicrotasks();
    expect(statusBanner?.textContent).toBe(t("popupLogCleared"));

    // Switch back to All Subscriptions view and confirm toolbar & cards return
    const headerSettingsBtn = root.querySelector(".ts-mgr-header-btn");
    expect(headerSettingsBtn?.getAttribute("aria-current")).toBe("page");

    const navButtons = root.querySelectorAll(".ts-mgr-nav-item");
    navButtons[0]?.click();
    expect(headerSettingsBtn?.getAttribute("aria-current")).toBe("false");
    expect(replacedUrls).toContain("/manager/index.html");
    expect(toolbar?.hidden).toBe(false);
    expect(viewCount?.hidden).toBe(false);
    expect(root.querySelectorAll(".ts-mgr-card")).toHaveLength(3);

    // Switch back to settings via header gear button (status banner clears on re-entry)
    headerSettingsBtn?.click();
    expect(headerSettingsBtn?.getAttribute("aria-current")).toBe("page");
    expect(replacedUrls).toContain("/manager/index.html?view=settings");
    expect(statusBanner?.hidden).toBe(true);
    expect(toolbar?.hidden).toBe(true);
    expect(root.querySelectorAll(".ts-mgr-settings-card")).toHaveLength(3);

    controller.dispose();
  });

  it("handles invalid/unreadable backups, reverts failed log level changes, and disables both sync buttons while syncing", async () => {
    const { doc, win, root } = createFakeDomEnvironment("?view=settings");
    const harness = createInMemoryUiHarness();

    const seeded = createDefaultState();
    seeded.channels = [
      {
        id: CH_ALPHA,
        name: "Alpha Kept",
        handle: "@alpha",
        url: `https://www.youtube.com/channel/${CH_ALPHA}`,
        avatarUrl: "",
        categoryIds: [],
        favorite: false,
        addedAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ];
    await harness.localStorage.set({
      [STATE_STORAGE_KEY]: seeded,
    });

    let syncPromiseResolve: () => void = () => {};
    const customTransport: RuntimeTransport = async (message) => {
      if (message.type === "TUBESHELF_SET_LOG_LEVEL") {
        return { ok: false, error: t("errBackgroundGeneric") };
      }
      if (message.type === "TUBESHELF_TRIGGER_SYNC") {
        await new Promise<void>((resolve) => {
          syncPromiseResolve = resolve;
        });
        return {
          ok: true,
          type: "TUBESHELF_TRIGGER_SYNC",
          result: { status: "opened_channels_page", tabId: 301 },
        };
      }
      return harness.transport(message);
    };

    const controller = createManagerController({
      root: root as unknown as HTMLElement,
      doc,
      win,
      transport: customTransport,
      stateStore: harness.stateStore,
      toast: harness.toast,
    });

    await controller.start();

    const fileInput = root.querySelector("#ts-import-file");
    const statusBanner = root.querySelector(".ts-mgr-status");
    expect(fileInput).not.toBeNull();
    expect(statusBanner).not.toBeNull();

    // 1. Malformed backup JSON shows error banner and preserves existing channel
    if (fileInput) {
      fileInput.files = [
        {
          name: "broken.json",
          text: async () => "{broken",
        },
      ];
      fileInput.dispatchEvent({ type: "change" });
      await flushMicrotasks();
    }
    expect(statusBanner?.hidden).toBe(false);
    expect(statusBanner?.dataset.tone).toBe("error");
    expect(root.querySelectorAll(".ts-mgr-nav-count")[0]?.textContent).toBe(
      "1",
    );

    // 2. Rejected file.text() shows localized read error banner
    if (fileInput) {
      fileInput.files = [
        {
          name: "unreadable.json",
          text: async () => {
            throw new Error("disk error");
          },
        },
      ];
      fileInput.dispatchEvent({ type: "change" });
      await flushMicrotasks();
    }
    expect(statusBanner?.hidden).toBe(false);
    expect(statusBanner?.dataset.tone).toBe("error");
    expect(statusBanner?.textContent).toBe(t("errReadBackupFile"));

    // 3. Failed TUBESHELF_SET_LOG_LEVEL reverts select value to persisted INFO
    const logSelect = root.querySelector("#ts-log-level");
    expect(logSelect).not.toBeNull();
    if (logSelect) {
      logSelect.value = "TRACE";
      logSelect.dispatchEvent({ type: "change" });
      await flushMicrotasks();
      expect(logSelect.value).toBe("INFO");
    }
    expect(statusBanner?.dataset.tone).toBe("error");
    expect(statusBanner?.textContent).toBe(t("errBackgroundGeneric"));

    // 4. Both sidebar and settings-card sync buttons disable in lockstep during in-flight sync
    const sidebarSyncBtn = root
      .querySelector(".ts-mgr-brand-row")
      ?.querySelector(".ts-btn");
    const cardSyncBtn = root
      .querySelectorAll(".ts-mgr-settings-card")[0]
      ?.querySelector(".ts-btn");
    expect(sidebarSyncBtn).not.toBeNull();
    expect(cardSyncBtn).not.toBeNull();

    cardSyncBtn?.click();
    await Promise.resolve();

    expect(sidebarSyncBtn?.disabled).toBe(true);
    expect(cardSyncBtn?.disabled).toBe(true);

    syncPromiseResolve();
    await flushMicrotasks();

    expect(sidebarSyncBtn?.disabled).toBe(false);
    expect(cardSyncBtn?.disabled).toBe(false);
    expect(statusBanner?.dataset.tone).toBe("info");
    expect(statusBanner?.textContent).toBe(
      formatSyncTriggerNotice({
        status: "opened_channels_page",
        tabId: 301,
      }).message,
    );

    controller.dispose();
  });
});
