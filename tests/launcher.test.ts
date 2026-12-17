import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createLauncherController,
  LAUNCHER_ROOT_ID,
} from "../src/content/launcher";
import {
  createCategory,
  createDefaultState,
  reconcileSubscriptions,
  setChannelCategories,
  type TubeShelfState,
  toggleChannelFavorite,
} from "../src/domain";
import {
  createContentStateStore,
  type RuntimeMessage,
  type RuntimeResponse,
  t,
} from "../src/shared";

interface FakeEvent {
  target: FakeElement | null;
  key?: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  isComposing: boolean;
  defaultPrevented: boolean;
  stopped: boolean;
  preventDefault: () => void;
  stopPropagation: () => void;
}

class FakeNode {
  parentElement: FakeElement | null = null;
  textContent: string | null = "";

  get isConnected(): boolean {
    let cur: FakeNode | null = this;
    while (cur.parentElement) {
      cur = cur.parentElement;
    }
    return cur instanceof FakeElement && cur.tagName === "HTML";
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
  href = "";
  title = "";
  src = "";
  alt = "";
  loading = "";
  decoding = "";
  referrerPolicy = "";
  type = "";
  value = "";
  placeholder = "";
  disabled = false;
  hidden = false;
  tabIndex = 0;
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  childNodes: FakeNode[] = [];
  listeners = new Map<string, Array<(event: FakeEvent) => void>>();
  onFocus?: (el: FakeElement) => void;

  constructor(tagName: string, onFocus?: (el: FakeElement) => void) {
    super();
    this.tagName = tagName.toUpperCase();
    this.onFocus = onFocus;
  }

  get classList() {
    return {
      add: (...tokens: string[]) => {
        const current = new Set(this.className.split(/\s+/).filter(Boolean));
        for (const token of tokens) {
          current.add(token);
        }
        this.className = Array.from(current).join(" ");
      },
      contains: (token: string) =>
        this.className.split(/\s+/).filter(Boolean).includes(token),
    };
  }

  get children(): FakeElement[] {
    return this.childNodes.filter(
      (node): node is FakeElement => node instanceof FakeElement,
    );
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === "id") this.id = value;
  }

  getAttribute(name: string): string | null {
    if (name === "id" && this.id) return this.id;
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

  appendChild(node: FakeNode): FakeNode {
    node.remove();
    node.parentElement = this;
    this.childNodes.push(node);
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

  querySelectorAll(selector: string): FakeElement[] {
    const results: FakeElement[] = [];
    const seen = new Set<FakeElement>();
    const parts = selector
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const visit = (el: FakeElement) => {
      for (const child of el.children) {
        if (parts.some((p) => matchToken(child, p)) && !seen.has(child)) {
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

  dispatchEvent(eventName: string, extra?: Partial<FakeEvent>): FakeEvent {
    const event: FakeEvent = {
      target: extra?.target ?? this,
      key: extra?.key,
      altKey: extra?.altKey ?? false,
      ctrlKey: extra?.ctrlKey ?? false,
      metaKey: extra?.metaKey ?? false,
      isComposing: extra?.isComposing ?? false,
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
    this.onFocus?.(this);
  }
}

function matchToken(el: FakeElement, token: string): boolean {
  if (token.startsWith("#")) {
    return el.id === token.slice(1);
  }
  if (token.startsWith(".")) {
    return el.classList.contains(token.slice(1));
  }
  return el.tagName.toLowerCase() === token.toLowerCase();
}

function collectText(node: FakeNode): string {
  if (!(node instanceof FakeElement)) {
    return node.textContent ?? "";
  }
  if (node.childNodes.length === 0) {
    return node.textContent ?? "";
  }
  return node.childNodes.map((child) => collectText(child)).join("");
}

function createFakeDomEnv() {
  let activeElement: FakeElement | null = null;
  const setFocus = (el: FakeElement) => {
    activeElement = el;
  };

  const documentElement = new FakeElement("html", setFocus);
  const body = new FakeElement("body", setFocus);
  documentElement.append(body);

  const docListeners = new Map<string, Array<(event: FakeEvent) => void>>();

  const fakeDoc = {
    documentElement,
    body,
    get activeElement() {
      return activeElement;
    },
    createElement: (tag: string) => new FakeElement(tag, setFocus),
    createElementNS: (_ns: string, tag: string) =>
      new FakeElement(tag, setFocus),
    createTextNode: (text: string) =>
      Object.assign(new FakeNode(), { textContent: text }),
    createDocumentFragment: () => new FakeElement("#FRAGMENT", setFocus),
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
        altKey: extra?.altKey ?? false,
        ctrlKey: extra?.ctrlKey ?? false,
        metaKey: extra?.metaKey ?? false,
        isComposing: extra?.isComposing ?? false,
        defaultPrevented: false,
        stopped: false,
        preventDefault: () => {
          event.defaultPrevented = true;
        },
        stopPropagation: () => {
          event.stopped = true;
        },
      };
      for (const cb of [...(docListeners.get(eventName) ?? [])]) {
        cb(event);
      }
      return event;
    },
  };

  const winListeners = new Map<string, Array<(event: FakeEvent) => void>>();
  const fakeWin = {
    location: {
      href: "https://www.youtube.com/",
      assign: vi.fn((url: string) => {
        fakeWin.location.href = url;
      }),
    },
    open: vi.fn(),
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
    emitNavigateFinish: () => {
      const event: FakeEvent = {
        target: null,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        isComposing: false,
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
        id: "UC_nomad_001",
        name: "노마드 코더",
        handle: "@nomadcoders",
        url: "https://www.youtube.com/@nomadcoders",
        avatarUrl: "",
      },
      {
        id: "UC_dev_002",
        name: "개발바닥",
        handle: "@devbadak",
        url: "https://www.youtube.com/@devbadak",
        avatarUrl: "",
      },
      {
        id: "UC_swift_003",
        name: "Swift Lab",
        handle: "@swiftlab",
        url: "https://www.youtube.com/@swiftlab",
        avatarUrl: "",
      },
    ],
    "2026-03-01T00:00:00.000Z",
  ).nextState;

  const catRes = createCategory(state, { name: "개발" });
  if (catRes.ok) state = catRes.value;
  const favRes = toggleChannelFavorite(state, "UC_nomad_001");
  if (favRes.ok) state = favRes.value;
  const catId = state.categories[0]?.id ?? "";
  const assignRes = setChannelCategories(state, "UC_dev_002", [catId]);
  if (assignRes.ok) state = assignRes.value;
  return state;
}

describe("Alt+Y quick launcher command palette", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("toggles centered modal, adapts Dark/Light theme, renders keyboard footer hints, and filters by chosung", async () => {
    const { fakeDoc, doc, win } = createFakeDomEnv();
    fakeDoc.documentElement.setAttribute("dark", "");

    const triggerEl = fakeDoc.createElement("button");
    fakeDoc.body.appendChild(triggerEl);
    triggerEl.focus();

    const state = createSampleState();
    const store = createContentStateStore({
      fetchState: async () => state,
      addStorageListener: () => {},
      removeStorageListener: () => {},
    });
    await store.start();

    const launcher = createLauncherController({
      stateStore: store,
      doc,
      win,
    });
    launcher.start();

    expect(launcher.isOpen()).toBe(false);
    launcher.toggle();
    expect(launcher.isOpen()).toBe(true);

    const backdrop = fakeDoc.querySelector(`#${LAUNCHER_ROOT_ID}`);
    expect(backdrop).not.toBeNull();
    expect(backdrop?.dataset.ytTheme).toBe("dark");

    // Favorites sorted first: 노마드 코더 -> 개발바닥 -> Swift Lab
    const initialRows = backdrop?.querySelectorAll(".ts-launcher-row") ?? [];
    expect(initialRows.length).toBe(3);
    expect(initialRows[0]?.dataset.channelId).toBe("UC_nomad_001");
    expect(initialRows[0]?.dataset.active).toBe("true");

    // Footer keyboard hints
    const footer = backdrop?.querySelector(".ts-launcher-footer");
    const footerText = footer ? collectText(footer) : "";
    expect(footerText).toContain("↑↓ 이동");
    expect(footerText).toContain("Enter 채널 열기");
    expect(footerText).toContain("S 즐겨찾기");
    expect(footerText).toContain("C 최신 링크 복사");

    // Korean chosung search: ㄱㅂ -> 개발바닥
    const input = backdrop?.querySelector(".ts-search-input");
    expect(input).not.toBeNull();
    expect(fakeDoc.activeElement).toBe(input);

    if (input) {
      input.value = "ㄱㅂ";
      input.dispatchEvent("input");
    }

    const filteredRows = backdrop?.querySelectorAll(".ts-launcher-row") ?? [];
    expect(filteredRows.length).toBe(1);
    expect(filteredRows[0]?.dataset.channelId).toBe("UC_dev_002");

    // Light theme switches live on toggle
    launcher.toggle();
    expect(launcher.isOpen()).toBe(false);
    expect(fakeDoc.querySelector(`#${LAUNCHER_ROOT_ID}`)).toBeNull();
    expect(fakeDoc.activeElement).toBe(triggerEl);

    fakeDoc.documentElement.removeAttribute("dark");
    launcher.toggle();
    expect(fakeDoc.querySelector(`#${LAUNCHER_ROOT_ID}`)?.dataset.ytTheme).toBe(
      "light",
    );

    launcher.dispose();
    store.dispose();
  });

  it("supports arrow navigation, favorite toggle (S), RSS link copy (C), Enter to open /videos, Esc/backdrop/navigation close, and YouTube shortcut isolation", async () => {
    const { fakeDoc, fakeWin, doc, win } = createFakeDomEnv();
    let serverState = createSampleState();
    const toasts: string[] = [];
    const copiedTexts: string[] = [];
    const openedCalls: Array<{ url: string; newTab: boolean }> = [];
    const sentMessages: RuntimeMessage[] = [];

    const store = createContentStateStore({
      fetchState: async () => serverState,
      addStorageListener: () => {},
      removeStorageListener: () => {},
    });
    await store.start();

    const launcher = createLauncherController({
      stateStore: store,
      doc,
      win,
      toast: {
        show: (msg) => toasts.push(msg),
        showProgress: () => {},
        updateProgress: () => {},
        complete: (msg) => toasts.push(msg),
        dismiss: () => {},
      },
      copyText: async (text) => {
        copiedTexts.push(text);
        return true;
      },
      openUrl: (url, newTab) => {
        openedCalls.push({ url, newTab });
      },
      sendMessage: async (msg): Promise<RuntimeResponse> => {
        sentMessages.push(msg);
        if (msg.type === "TUBESHELF_TOGGLE_FAVORITE") {
          const res = toggleChannelFavorite(serverState, msg.channelId);
          if (res.ok) {
            serverState = res.value;
            return { ok: true, type: msg.type, state: serverState };
          }
        }
        if (msg.type === "TUBESHELF_FETCH_CHANNEL_RSS") {
          return {
            ok: true,
            type: msg.type,
            channelId: msg.channelId,
            videos: [
              {
                videoId: "video_aaa_1",
                channelId: msg.channelId,
                title: "First Video",
                url: "https://www.youtube.com/watch?v=video_aaa_1",
                publishedAt: "2026-12-07T01:00:00+00:00",
                isShort: false,
              },
              {
                videoId: "video_bbb_2",
                channelId: msg.channelId,
                title: "Second Video",
                url: "https://www.youtube.com/watch?v=video_bbb_2",
                publishedAt: "2026-12-06T01:00:00+00:00",
                isShort: false,
              },
            ],
          };
        }
        return { ok: false, error: "Unhandled in mock" };
      },
    });
    launcher.start();
    launcher.open();

    const backdrop = fakeDoc.querySelector(`#${LAUNCHER_ROOT_ID}`);
    const input = backdrop?.querySelector(".ts-search-input") ?? null;
    const list = backdrop?.querySelector(".ts-launcher-list") ?? null;

    // Typing 's' inside search input must NOT toggle favorite or call preventDefault
    const typingEvent = fakeDoc.dispatchDocEvent("keydown", {
      target: input,
      key: "s",
    });
    expect(typingEvent.defaultPrevented).toBe(false);
    expect(typingEvent.stopped).toBe(true);
    expect(sentMessages.length).toBe(0);

    // ArrowDown from input moves selection to index 1 (개발바닥) and focuses listbox
    const downFromInput = fakeDoc.dispatchDocEvent("keydown", {
      target: input,
      key: "ArrowDown",
    });
    expect(downFromInput.defaultPrevented).toBe(true);
    expect(fakeDoc.activeElement).toBe(list);

    let rows = backdrop?.querySelectorAll(".ts-launcher-row") ?? [];
    expect(rows[1]?.dataset.channelId).toBe("UC_dev_002");
    expect(rows[1]?.dataset.active).toBe("true");

    // ArrowDown again moves to index 2 (Swift Lab); ArrowUp returns to index 1 (개발바닥)
    fakeDoc.dispatchDocEvent("keydown", { target: list, key: "ArrowDown" });
    rows = backdrop?.querySelectorAll(".ts-launcher-row") ?? [];
    expect(rows[2]?.dataset.channelId).toBe("UC_swift_003");
    expect(rows[2]?.dataset.active).toBe("true");

    fakeDoc.dispatchDocEvent("keydown", { target: list, key: "ArrowUp" });
    rows = backdrop?.querySelectorAll(".ts-launcher-row") ?? [];
    expect(rows[1]?.dataset.channelId).toBe("UC_dev_002");
    expect(rows[1]?.dataset.active).toBe("true");

    // Press S in listbox -> toggles favorite on 개발바닥, stays selected on 개발바닥
    const favEvent = fakeDoc.dispatchDocEvent("keydown", {
      target: list,
      key: "s",
    });
    expect(favEvent.defaultPrevented).toBe(true);
    await new Promise((r) => setTimeout(r, 0));

    expect(sentMessages[0]).toEqual({
      type: "TUBESHELF_TOGGLE_FAVORITE",
      channelId: "UC_dev_002",
    });
    expect(toasts.at(-1)).toContain("즐겨찾기에 추가됨");

    rows = backdrop?.querySelectorAll(".ts-launcher-row") ?? [];
    const activeRowAfterFav = rows.find((r) => r.dataset.active === "true");
    expect(activeRowAfterFav?.dataset.channelId).toBe("UC_dev_002");

    // Press C in listbox -> fetches RSS and copies latest links
    const copyEvent = fakeDoc.dispatchDocEvent("keydown", {
      target: list,
      key: "c",
    });
    expect(copyEvent.defaultPrevented).toBe(true);
    await new Promise((r) => setTimeout(r, 0));

    expect(sentMessages[1]).toEqual({
      type: "TUBESHELF_FETCH_CHANNEL_RSS",
      channelId: "UC_dev_002",
    });
    expect(copiedTexts[0]).toBe(
      "https://www.youtube.com/watch?v=video_aaa_1\nhttps://www.youtube.com/watch?v=video_bbb_2",
    );
    expect(toasts.at(-1)).toContain("최신 링크 2개 복사됨");

    // Press Enter -> opens /videos and closes modal
    fakeDoc.dispatchDocEvent("keydown", { target: list, key: "Enter" });
    expect(openedCalls).toEqual([
      { url: "https://www.youtube.com/@devbadak/videos", newTab: false },
    ]);
    expect(launcher.isOpen()).toBe(false);

    // Reopen and verify Alt+S and Alt+C work from search input, and Ctrl+Enter opens new tab
    // Both 개발바닥 (ㄱ) and 노마드 코더 (ㄴ) are favorites now, so 개발바닥 is first.
    launcher.open();
    const reopenedInput =
      fakeDoc
        .querySelector(`#${LAUNCHER_ROOT_ID}`)
        ?.querySelector(".ts-search-input") ?? null;
    fakeDoc.dispatchDocEvent("keydown", {
      target: reopenedInput,
      key: "s",
      altKey: true,
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(sentMessages.at(-1)).toEqual({
      type: "TUBESHELF_TOGGLE_FAVORITE",
      channelId: "UC_dev_002",
    });

    // Selection remains pinned on 개발바닥 after unfavoriting
    fakeDoc.dispatchDocEvent("keydown", {
      target: reopenedInput,
      key: "c",
      altKey: true,
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(sentMessages.at(-1)).toEqual({
      type: "TUBESHELF_FETCH_CHANNEL_RSS",
      channelId: "UC_dev_002",
    });

    fakeDoc.dispatchDocEvent("keydown", {
      target: reopenedInput,
      key: "Enter",
      ctrlKey: true,
    });
    expect(openedCalls.at(-1)).toEqual({
      url: "https://www.youtube.com/@devbadak/videos",
      newTab: true,
    });
    expect(launcher.isOpen()).toBe(false);

    // Esc closes modal, and backdrop click closes modal, and yt-navigate-finish closes modal
    launcher.open();
    fakeDoc.dispatchDocEvent("keydown", { key: "Escape" });
    expect(launcher.isOpen()).toBe(false);

    launcher.open();
    const reopenedBackdrop = fakeDoc.querySelector(`#${LAUNCHER_ROOT_ID}`);
    reopenedBackdrop?.dispatchEvent("click", { target: reopenedBackdrop });
    expect(launcher.isOpen()).toBe(false);

    launcher.open();
    fakeWin.emitNavigateFinish();
    expect(launcher.isOpen()).toBe(false);

    // Verify isComposing guard does not trigger shortcuts or Escape
    launcher.open();
    const composingEsc = fakeDoc.dispatchDocEvent("keydown", {
      key: "Escape",
      isComposing: true,
    });
    expect(composingEsc.defaultPrevented).toBe(false);
    expect(composingEsc.stopped).toBe(true);
    expect(launcher.isOpen()).toBe(true);

    // Verify '/' and 'Backspace' in listbox refocus search input
    const currentBackdrop = fakeDoc.querySelector(`#${LAUNCHER_ROOT_ID}`);
    const currentInput = currentBackdrop?.querySelector(".ts-search-input");
    const currentList = currentBackdrop?.querySelector(".ts-launcher-list");
    currentList?.focus();
    expect(fakeDoc.activeElement).toBe(currentList);
    fakeDoc.dispatchDocEvent("keydown", { target: currentList, key: "/" });
    expect(fakeDoc.activeElement).toBe(currentInput);

    currentList?.focus();
    fakeDoc.dispatchDocEvent("keydown", {
      target: currentList,
      key: "Backspace",
    });
    expect(fakeDoc.activeElement).toBe(currentInput);

    launcher.dispose();
    store.dispose();
  });

  it("handles empty channels, RSS error/empty states, and >50 match cap notice", async () => {
    const { fakeDoc, doc, win } = createFakeDomEnv();
    const toasts: string[] = [];

    const emptyState = createDefaultState();
    const store = createContentStateStore({
      fetchState: async () => emptyState,
      addStorageListener: () => {},
      removeStorageListener: () => {},
    });
    await store.start();

    let nextRssMode: "empty" | "error" = "empty";
    const launcher = createLauncherController({
      stateStore: store,
      doc,
      win,
      toast: {
        show: (msg) => toasts.push(msg),
        showProgress: () => {},
        updateProgress: () => {},
        complete: (msg) => toasts.push(msg),
        dismiss: () => {},
      },
      sendMessage: async (msg): Promise<RuntimeResponse> => {
        if (msg.type === "TUBESHELF_FETCH_CHANNEL_RSS") {
          if (nextRssMode === "error") {
            return { ok: false, error: t("errRssHttpStatus", 503) };
          }
          return {
            ok: true,
            type: msg.type,
            channelId: msg.channelId,
            videos: [],
          };
        }
        return { ok: false, error: "Unhandled" };
      },
    });
    launcher.start();
    launcher.open();

    expect(fakeDoc.querySelector(".ts-launcher-empty")?.textContent).toContain(
      "구독 채널이 아직 없습니다",
    );

    // Populate 55 channels -> capped at 50 rows with .ts-launcher-more banner
    const scanned = Array.from({ length: 55 }, (_, i) => ({
      id: `UC_bulk_${String(i).padStart(3, "0")}`,
      name: `채널 ${String(i).padStart(2, "0")}`,
      handle: `@bulk${i}`,
      url: `https://www.youtube.com/@bulk${i}`,
      avatarUrl: "",
    }));
    const manyState = reconcileSubscriptions(
      emptyState,
      scanned,
      "2026-03-01T00:00:00.000Z",
    ).nextState;
    store.setState(manyState);

    const backdrop = fakeDoc.querySelector(`#${LAUNCHER_ROOT_ID}`);
    expect(backdrop?.querySelectorAll(".ts-launcher-row").length).toBe(50);
    expect(backdrop?.querySelector(".ts-launcher-more")?.textContent).toContain(
      "상위 50개 표시 중 (총 55개 매칭)",
    );

    // Empty RSS feed toast and error RSS toast
    const list = backdrop?.querySelector(".ts-launcher-list") ?? null;
    fakeDoc.dispatchDocEvent("keydown", { target: list, key: "c" });
    await new Promise((r) => setTimeout(r, 0));
    expect(toasts.at(-1)).toContain("복사할 최신 영상이 없습니다");

    nextRssMode = "error";
    fakeDoc.dispatchDocEvent("keydown", { target: list, key: "c" });
    await new Promise((r) => setTimeout(r, 0));
    expect(toasts.at(-1)).toBe("RSS 불러오기 실패 (HTTP 503)");

    launcher.dispose();
    store.dispose();
  });
});
