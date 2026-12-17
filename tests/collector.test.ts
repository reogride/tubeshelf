import { afterEach, describe, expect, it, vi } from "vitest";
import {
  COLLECTOR_BAR_ID,
  COLLECTOR_POPOVER_ID,
  createCollectorController,
} from "../src/content/collector";
import { createDefaultState, type TubeShelfState } from "../src/domain";
import { createContentStateStore } from "../src/shared";
import type { ToastController } from "../src/ui";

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

class FakeElement extends FakeNode {
  tagName: string;
  id = "";
  className = "";
  type = "";
  value = "";
  placeholder = "";
  title = "";
  disabled = false;
  hidden = false;
  checked = false;
  selected = false;
  scrollHeight = 1000;
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  childNodes: FakeNode[] = [];
  listeners = new Map<string, Array<(event: FakeEvent) => void>>();

  constructor(tagName: string) {
    super();
    this.tagName = tagName.toUpperCase();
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

  get firstElementChild(): FakeElement | null {
    return this.children[0] ?? null;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === "id") this.id = value;
    if (name === "class") this.className = value;
    if (name === "title") this.title = value;
  }

  getAttribute(name: string): string | null {
    if (name === "id" && this.id) return this.id;
    if (name === "title" && this.title) return this.title;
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
      this.appendChild(node);
    }
  }

  appendChild(node: FakeNode): FakeNode {
    if (node instanceof FakeElement && node.tagName === "#FRAGMENT") {
      for (const child of [...node.childNodes]) {
        this.appendChild(child);
      }
      return node;
    }
    node.remove();
    node.parentElement = this;
    this.childNodes.push(node);
    return node;
  }

  insertBefore(node: FakeNode, ref: FakeNode | null): FakeNode {
    if (!ref) {
      return this.appendChild(node);
    }
    if (node instanceof FakeElement && node.tagName === "#FRAGMENT") {
      for (const child of [...node.childNodes]) {
        this.insertBefore(child, ref);
      }
      return node;
    }
    node.remove();
    const index = this.childNodes.indexOf(ref);
    if (index < 0) {
      return this.appendChild(node);
    }
    node.parentElement = this;
    this.childNodes.splice(index, 0, node);
    return node;
  }

  replaceChildren(...nodes: FakeNode[]): void {
    for (const existing of [...this.childNodes]) {
      existing.parentElement = null;
    }
    this.childNodes = [];
    for (const node of nodes) {
      this.appendChild(node);
    }
  }

  querySelectorAll(selector: string): FakeElement[] {
    const results: FakeElement[] = [];
    const seen = new Set<FakeElement>();
    const chains = selector
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const visit = (el: FakeElement) => {
      for (const child of el.children) {
        if (
          chains.some((chain) => matchesDescendantChain(child, chain, this)) &&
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

  getBoundingClientRect(): {
    left: number;
    top: number;
    right: number;
    bottom: number;
    width: number;
    height: number;
  } {
    return {
      left: 800,
      top: 100,
      right: 920,
      bottom: 132,
      width: 120,
      height: 32,
    };
  }

  addEventListener(event: string, cb: (event: FakeEvent) => void): void {
    const list = this.listeners.get(event) ?? [];
    list.push(cb);
    this.listeners.set(event, list);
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
    this.dispatchEvent("click");
  }

  focus(): void {
    // no-op in fake DOM
  }
}

function matchCompoundToken(el: FakeElement, token: string): boolean {
  let remaining = token.trim();
  if (!remaining) return false;

  // Attribute selectors [...]
  while (true) {
    const attrMatch = remaining.match(
      /\[([^\]=*]+)(?:(\*)?=["']([^"']*)["'])?\]/,
    );
    if (!attrMatch) break;
    const attrName = attrMatch[1] ?? "";
    const isContains = attrMatch[2] === "*";
    const expected = attrMatch[3];
    const actual = el.getAttribute(attrName);
    if (expected === undefined) {
      if (!el.hasAttribute(attrName)) return false;
    } else if (actual === null) {
      return false;
    } else if (isContains) {
      if (!actual.includes(expected)) return false;
    } else if (actual !== expected) {
      return false;
    }
    remaining = remaining.replace(attrMatch[0], "");
  }

  if (!remaining) return true;

  const segments = remaining.match(/(?:[#.][A-Za-z0-9_-]+|[A-Za-z0-9_-]+)/g);
  if (!segments) return false;

  for (const part of segments) {
    if (part.startsWith("#")) {
      if (el.id !== part.slice(1)) return false;
    } else if (part.startsWith(".")) {
      const cls = part.slice(1);
      if (!el.className.split(/\s+/).filter(Boolean).includes(cls)) {
        return false;
      }
    } else if (el.tagName !== part.toUpperCase()) {
      return false;
    }
  }
  return true;
}

function matchesDescendantChain(
  el: FakeElement,
  chain: string,
  boundary: FakeElement,
): boolean {
  const parts = chain.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return false;
  const last = parts[parts.length - 1] ?? "";
  if (!matchCompoundToken(el, last)) {
    return false;
  }
  if (parts.length === 1) {
    return true;
  }

  let partIndex = parts.length - 2;
  let ancestor = el.parentElement;
  while (ancestor && ancestor !== boundary.parentElement) {
    const targetToken = parts[partIndex] ?? "";
    if (matchCompoundToken(ancestor, targetToken)) {
      partIndex -= 1;
      if (partIndex < 0) {
        return true;
      }
    }
    ancestor = ancestor.parentElement;
  }
  return false;
}

class FakeDocument {
  documentElement: FakeElement;
  body: FakeElement;
  title = "YouTube";
  listeners = new Map<string, Array<(event: FakeEvent) => void>>();

  constructor() {
    this.documentElement = new FakeElement("html");
    this.body = new FakeElement("body");
    this.documentElement.appendChild(this.body);
  }

  createElement(tagName: string): FakeElement {
    return new FakeElement(tagName);
  }

  createElementNS(_ns: string, tagName: string): FakeElement {
    return new FakeElement(tagName);
  }

  createDocumentFragment(): FakeElement {
    return new FakeElement("#FRAGMENT");
  }

  createTextNode(text: string): FakeNode {
    const node = new FakeNode();
    node.textContent = text;
    return node;
  }

  querySelector(selector: string): FakeElement | null {
    return this.documentElement.querySelector(selector);
  }

  querySelectorAll(selector: string): FakeElement[] {
    return this.documentElement.querySelectorAll(selector);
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

  dispatchEvent(eventName: string, extra?: Partial<FakeEvent>): void {
    for (const cb of this.listeners.get(eventName) ?? []) {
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
      cb(event);
    }
  }
}

class FakeWindow {
  location = {
    pathname: "/results",
    href: "https://www.youtube.com/results?search_query=test",
  };
  innerWidth = 1280;
  innerHeight = 720;
  listeners = new Map<string, Array<() => void>>();
  scrollCalls: Array<{ x: number; y: number }> = [];

  addEventListener(event: string, cb: () => void): void {
    const list = this.listeners.get(event) ?? [];
    list.push(cb);
    this.listeners.set(event, list);
  }

  removeEventListener(event: string, cb: () => void): void {
    const list = this.listeners.get(event) ?? [];
    this.listeners.set(
      event,
      list.filter((fn) => fn !== cb),
    );
  }

  dispatchEvent(event: string): void {
    for (const cb of this.listeners.get(event) ?? []) {
      cb();
    }
  }

  scrollTo(x: number, y: number): void {
    this.scrollCalls.push({ x, y });
  }

  setTimeout(cb: () => void, ms: number): number {
    return globalThis.setTimeout(cb, ms) as unknown as number;
  }

  clearTimeout(id: number): void {
    globalThis.clearTimeout(id);
  }
}

function buildVideoCard(
  tagName: string,
  opts: {
    videoId: string;
    title: string;
    href?: string;
    channelName?: string;
    isShortOverlay?: boolean;
    isAdBadge?: boolean;
    isLiveOverlay?: boolean;
  },
): FakeElement {
  const card = new FakeElement(tagName);
  const anchor = new FakeElement("a");
  anchor.id = "video-title";
  anchor.setAttribute(
    "href",
    opts.href ?? `/watch?v=${opts.videoId}&pp=ygUXdGVzdA%3D%3D&t=30s`,
  );
  anchor.setAttribute("title", opts.title);
  anchor.textContent = opts.title;

  const chNameWrap = new FakeElement("ytd-channel-name");
  const chText = new FakeElement("yt-formatted-string");
  chText.id = "text";
  chText.textContent = opts.channelName ?? "개발바닥";
  chNameWrap.appendChild(chText);

  card.append(anchor, chNameWrap);

  if (opts.isShortOverlay) {
    const badge = new FakeElement("div");
    badge.setAttribute("overlay-style", "SHORTS");
    card.appendChild(badge);
  }
  if (opts.isAdBadge) {
    const adBadge = new FakeElement("div");
    adBadge.className = "badge-style-type-ad";
    card.appendChild(adBadge);
  }
  if (opts.isLiveOverlay) {
    const liveBadge = new FakeElement("div");
    liveBadge.setAttribute("overlay-style", "LIVE");
    card.appendChild(liveBadge);
  }

  return card;
}

function createFakeStateStore(
  initialState: TubeShelfState = createDefaultState(),
) {
  const store = createContentStateStore({
    fetchState: async () => initialState,
  });
  store.setState(initialState);
  return store;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("YouTube 1-line link collector controller", () => {
  it("mounts on /results, excludes Shorts/ads/live by default, filters with chosung without losing input identity, and copies canonical URLs", async () => {
    const doc = new FakeDocument();
    const win = new FakeWindow();
    vi.stubGlobal("document", doc);
    vi.stubGlobal("window", win);
    const searchRoot = new FakeElement("ytd-search");
    const primary = new FakeElement("div");
    primary.id = "primary";

    primary.append(
      buildVideoCard("ytd-video-renderer", {
        videoId: "VidNormal01",
        title: "TypeScript 7.0 완벽 정리",
        channelName: "노마드 코더",
      }),
      buildVideoCard("ytd-video-renderer", {
        videoId: "VidNormal02",
        title: "개발바닥 시스템 설계",
        channelName: "개발바닥",
      }),
      buildVideoCard("ytd-reel-item-renderer", {
        videoId: "VidShort003",
        title: "Quick tip #shorts",
        href: "/shorts/VidShort003",
        isShortOverlay: true,
      }),
      buildVideoCard("ytd-ad-slot-renderer", {
        videoId: "VidAdSlot04",
        title: "Sponsored Cloud Platform",
        isAdBadge: true,
      }),
      buildVideoCard("ytd-video-renderer", {
        videoId: "VidLive0005",
        title: "Live Coding Q&A",
        href: "/live/VidLive0005",
        isLiveOverlay: true,
      }),
    );

    searchRoot.appendChild(primary);
    doc.body.appendChild(searchRoot);

    const copiedTexts: string[] = [];
    const toasts: string[] = [];
    const fakeToast: ToastController = {
      show: (msg) => toasts.push(msg),
      showProgress: vi.fn(),
      updateProgress: vi.fn(),
      complete: vi.fn(),
      dismiss: vi.fn(),
    };

    const controller = createCollectorController({
      stateStore: createFakeStateStore(),
      doc: doc as unknown as Document,
      win: win as unknown as Window,
      detectTheme: () => "dark",
      toast: fakeToast,
      copyText: async (text) => {
        copiedTexts.push(text);
        return true;
      },
    });

    controller.start();

    const bar = doc.querySelector(`#${COLLECTOR_BAR_ID}`);
    expect(bar).not.toBeNull();
    expect(primary.firstElementChild).toBe(bar);
    expect(bar?.textContent).toContain("검색 결과 · 2개");

    const shortsBtn = bar
      ?.querySelectorAll("button")
      .find((b) => b.textContent.includes("Shorts 제외"));
    expect(shortsBtn?.getAttribute("aria-pressed")).toBe("true");

    // Primary copy copies normalized canonical watch URLs without &pp=/&t=
    const copyBtn = bar?.querySelector(".ts-collector-primary-btn");
    copyBtn?.click();
    await Promise.resolve();
    expect(copiedTexts[0]).toBe(
      "https://www.youtube.com/watch?v=VidNormal01\nhttps://www.youtube.com/watch?v=VidNormal02",
    );
    expect(toasts[0]).toContain("링크 2개 복사 완료");

    // Keyword chosung filter preserves input element identity
    const kwInput = bar?.querySelector(".ts-collector-input") as FakeElement;
    kwInput.value = "ㄱㅂㅂㄷ";
    kwInput.dispatchEvent("input");
    expect(doc.querySelector(`#${COLLECTOR_BAR_ID} .ts-collector-input`)).toBe(
      kwInput,
    );
    expect(bar?.textContent).toContain("검색 결과 · 1개");

    // Clear filter and switch format to Markdown
    kwInput.value = "";
    kwInput.dispatchEvent("input");

    const formatSelect = bar?.querySelector(
      ".ts-collector-select",
    ) as FakeElement;
    formatSelect.value = "markdown";
    formatSelect.dispatchEvent("change");
    copyBtn?.click();
    await Promise.resolve();
    expect(copiedTexts[1]).toBe(
      "- [TypeScript 7.0 완벽 정리](https://www.youtube.com/watch?v=VidNormal01)\n- [개발바닥 시스템 설계](https://www.youtube.com/watch?v=VidNormal02)",
    );

    // Toggle Shorts 제외 OFF -> now 3 videos (VidShort003 included)
    shortsBtn?.click();
    expect(shortsBtn?.getAttribute("aria-pressed")).toBe("false");
    expect(bar?.textContent).toContain("검색 결과 · 3개");

    // Navigate to unsupported /watch page -> toolbar is removed
    win.location.pathname = "/watch";
    win.dispatchEvent("yt-navigate-finish");
    expect(doc.querySelector(`#${COLLECTOR_BAR_ID}`)).toBeNull();

    controller.dispose();
  });

  it("supports selection mode checkboxes on video cards and copies only selected items", async () => {
    const doc = new FakeDocument();
    const win = new FakeWindow();
    vi.stubGlobal("document", doc);
    vi.stubGlobal("window", win);
    win.location.pathname = "/playlist";
    win.location.href = "https://www.youtube.com/playlist?list=PL123";

    const browse = new FakeElement("ytd-browse");
    browse.setAttribute("page-subtype", "playlist");
    const listWrap = new FakeElement("div");
    const playlistList = new FakeElement("ytd-playlist-video-list-renderer");
    playlistList.append(
      buildVideoCard("ytd-playlist-video-renderer", {
        videoId: "Playlist001",
        title: "Playlist Video One",
      }),
      buildVideoCard("ytd-playlist-video-renderer", {
        videoId: "Playlist002",
        title: "Playlist Video Two",
      }),
    );
    listWrap.appendChild(playlistList);
    browse.appendChild(listWrap);
    doc.body.appendChild(browse);

    const copiedTexts: string[] = [];
    const controller = createCollectorController({
      stateStore: createFakeStateStore(),
      doc: doc as unknown as Document,
      win: win as unknown as Window,
      copyText: async (text) => {
        copiedTexts.push(text);
        return true;
      },
    });

    controller.start();

    const bar = doc.querySelector(`#${COLLECTOR_BAR_ID}`);
    const selectModeBtn = bar
      ?.querySelectorAll("button")
      .find((b) => b.textContent.includes("선택 모드"));
    selectModeBtn?.click();

    const checkboxes = doc.querySelectorAll(".ts-card-select-checkbox");
    expect(checkboxes).toHaveLength(2);

    const secondBox = checkboxes[1] as FakeElement;
    secondBox.checked = true;
    secondBox.dispatchEvent("change");

    expect(bar?.textContent).toContain("1개 선택");
    const copyBtn = bar?.querySelector(".ts-collector-primary-btn");
    expect(copyBtn?.textContent).toContain("선택 복사 (1개)");
    copyBtn?.click();
    await Promise.resolve();

    expect(copiedTexts[0]).toBe("https://www.youtube.com/watch?v=Playlist002");

    controller.dispose();
  });

  it("auto-scrolls on channel /videos pages, morphs to abort button, stops on abort, and splits 50+ items in popover", async () => {
    const doc = new FakeDocument();
    const win = new FakeWindow();
    vi.stubGlobal("document", doc);
    vi.stubGlobal("window", win);
    win.location.pathname = "/@devchannel/videos";
    win.location.href = "https://www.youtube.com/@devchannel/videos";

    const browse = new FakeElement("ytd-browse");
    browse.setAttribute("page-subtype", "channels");
    const primary = new FakeElement("div");
    primary.id = "primary";
    const grid = new FakeElement("ytd-rich-grid-renderer");

    for (let i = 1; i <= 55; i += 1) {
      const id = `ChanVid_${String(i).padStart(3, "0")}`;
      grid.appendChild(
        buildVideoCard("ytd-rich-item-renderer", {
          videoId: id,
          title: `Channel Video ${i}`,
        }),
      );
    }
    primary.appendChild(grid);
    browse.appendChild(primary);
    doc.body.appendChild(browse);

    const copiedTexts: string[] = [];
    const toasts: string[] = [];
    const fakeToast: ToastController = {
      show: (msg) => toasts.push(msg),
      showProgress: vi.fn(),
      updateProgress: vi.fn(),
      complete: vi.fn(),
      dismiss: vi.fn(),
    };

    const controller = createCollectorController({
      stateStore: createFakeStateStore(),
      doc: doc as unknown as Document,
      win: win as unknown as Window,
      toast: fakeToast,
      copyText: async (text) => {
        copiedTexts.push(text);
        return true;
      },
      settleIntervalMs: 30,
      maxIdleRounds: 5,
    });

    controller.start();

    const bar = doc.querySelector(`#${COLLECTOR_BAR_ID}`);
    const optionsBtn = bar
      ?.querySelectorAll("button")
      .find((b) => b.textContent.includes("분할 · 옵션"));
    optionsBtn?.click();

    const popover = doc.querySelector(`#${COLLECTOR_POPOVER_ID}`);
    expect(popover).not.toBeNull();
    const chunk51Btn = popover
      ?.querySelectorAll(".ts-collector-chunk-btn")
      .find((b) => b.textContent.includes("51~55"));
    expect(chunk51Btn).toBeDefined();
    chunk51Btn?.click();
    await Promise.resolve();
    expect(copiedTexts[0]?.split("\n")).toHaveLength(5);

    // Start auto-load with 200 preset and abort immediately
    const autoLoadSelect = bar?.querySelector(
      ".ts-collector-autoload-select",
    ) as FakeElement;
    autoLoadSelect.value = "200";
    autoLoadSelect.dispatchEvent("change");

    const abortBtn = bar?.querySelector(".ts-collector-abort-btn");
    expect(abortBtn?.hidden).toBe(false);
    expect(abortBtn?.textContent).toContain("불러오는 중 55/200 · ■ 중단");

    abortBtn?.click();
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(abortBtn?.hidden).toBe(true);
    expect(win.scrollCalls.length).toBeGreaterThanOrEqual(1);
    expect(
      toasts.some((msg) => msg.includes("불러오기 중단 (55개 로드됨)")),
    ).toBe(true);

    const snapshot = controller.collectSnapshot();
    expect(snapshot.pageKind).toBe("channel_videos");
    expect(snapshot.videos).toHaveLength(55);
    expect(snapshot.isAutoLoading).toBe(false);

    controller.dispose();
  });
});
