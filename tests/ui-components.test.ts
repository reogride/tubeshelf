import { afterEach, describe, expect, it, vi } from "vitest";
import type { CategoryRecord, ChannelRecord } from "../src/domain";
import {
  createAvatar,
  createCategoryPill,
  createChannelRow,
  createColorSwatches,
  createSearchInput,
  createStarButton,
  createTodayBadge,
} from "../src/ui";

interface FakeEvent {
  stopped: boolean;
  stopPropagation: () => void;
}

class FakeNode {
  tagName: string;
  className = "";
  textContent: string | null = "";
  hidden = false;
  type = "";
  value = "";
  placeholder = "";
  src = "";
  alt = "";
  loading = "";
  decoding = "";
  referrerPolicy = "";
  title = "";
  disabled = false;
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  children: FakeNode[] = [];
  parentElement: FakeNode | null = null;
  listeners = new Map<string, Array<(event: FakeEvent) => void>>();

  constructor(tagName: string) {
    this.tagName = tagName;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  append(...nodes: FakeNode[]): void {
    for (const node of nodes) {
      node.parentElement = this;
      this.children.push(node);
    }
  }

  prepend(...nodes: FakeNode[]): void {
    for (let i = nodes.length - 1; i >= 0; i -= 1) {
      const node = nodes[i];
      if (!node) continue;
      node.parentElement = this;
      this.children.unshift(node);
    }
  }

  appendChild(node: FakeNode): FakeNode {
    node.parentElement = this;
    this.children.push(node);
    return node;
  }

  remove(): void {
    if (!this.parentElement) return;
    this.parentElement.children = this.parentElement.children.filter(
      (child) => child !== this,
    );
    this.parentElement = null;
  }

  addEventListener(event: string, cb: (event: FakeEvent) => void): void {
    const existing = this.listeners.get(event) ?? [];
    existing.push(cb);
    this.listeners.set(event, existing);
  }

  trigger(eventName: string): FakeEvent {
    const event: FakeEvent = {
      stopped: false,
      stopPropagation: () => {
        event.stopped = true;
      },
    };
    const handlers = this.listeners.get(eventName) ?? [];
    for (const handler of handlers) {
      handler(event);
    }
    return event;
  }

  focus(): void {}
}

function stubFakeDocument(): FakeNode[] {
  const created: FakeNode[] = [];
  vi.stubGlobal("document", {
    createElement: (tag: string) => {
      const node = new FakeNode(tag);
      created.push(node);
      return node;
    },
    createElementNS: (_ns: string, tag: string) => {
      const node = new FakeNode(tag);
      created.push(node);
      return node;
    },
  });
  return created;
}

describe("shared UI components", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders avatar with lazy img and removes img on error leaving monogram fallback", () => {
    const created = stubFakeDocument();

    createAvatar({
      name: "노마드 코더",
      avatarUrl: "https://yt3.ggpht.com/avatar.jpg",
      size: 28,
    });

    const avatar = created[0];
    expect(avatar?.style.width).toBe("28px");
    expect(avatar?.children).toHaveLength(2);
    const fallback = avatar?.children[0];
    const img = avatar?.children[1];
    expect(fallback?.textContent).toBe("노");
    expect(img?.loading).toBe("lazy");

    img?.trigger("error");
    expect(avatar?.children).toHaveLength(1);
    expect(avatar?.children[0]?.textContent).toBe("노");
  });

  it("renders category pill and star button with stopPropagation", () => {
    const created = stubFakeDocument();

    createCategoryPill({
      name: "개발",
      color: "#3EA6FF",
    });

    const pill = created[0];
    expect(pill?.children[0]?.style.backgroundColor).toBe("#3EA6FF");
    expect(pill?.children[1]?.textContent).toBe("개발");

    const onToggle = vi.fn();
    const starBtnCountBefore = created.length;
    createStarButton({
      favorite: true,
      onToggle,
    });
    const starBtn = created[starBtnCountBefore];
    expect(starBtn?.dataset.favorite).toBe("true");
    expect(starBtn?.getAttribute("aria-pressed")).toBe("true");

    const ev = starBtn?.trigger("click");
    expect(ev?.stopped).toBe(true);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it("renders channel row with pills, open handler, assign handler, and star toggle", () => {
    const created = stubFakeDocument();

    const channel: ChannelRecord = {
      id: "UC_test_001",
      name: "개발바닥",
      handle: "@devbadak",
      url: "https://www.youtube.com/@devbadak",
      avatarUrl: "",
      favorite: false,
      categoryIds: ["cat_1"],
      addedAt: "2026-03-01T00:00:00.000Z",
      updatedAt: "2026-03-01T00:00:00.000Z",
    };
    const categories: CategoryRecord[] = [
      {
        id: "cat_1",
        name: "개발",
        color: "#3EA6FF",
        order: 0,
        trackRssToday: false,
      },
    ];

    const onOpen = vi.fn();
    const onToggleFavorite = vi.fn();
    const onAssignCategories = vi.fn();

    createChannelRow({
      channel,
      categories,
      onOpen,
      onToggleFavorite,
      onAssignCategories,
    });

    const row = created[0];
    const mainBtn = row?.children[0];
    const actions = row?.children[1];
    expect(actions?.children).toHaveLength(2);

    mainBtn?.trigger("click");
    expect(onOpen).toHaveBeenCalledWith(channel);

    actions?.children[0]?.trigger("click");
    expect(onAssignCategories).toHaveBeenCalledTimes(1);

    actions?.children[1]?.trigger("click");
    expect(onToggleFavorite).toHaveBeenCalledWith(channel);
  });

  it("renders search input with clear button lifecycle", () => {
    const created = stubFakeDocument();

    const onInput = vi.fn();
    createSearchInput({
      placeholder: "채널 검색",
      onInput,
    });
    const wrapper = created[0];
    const input = wrapper?.children[1];
    const clearBtn = wrapper?.children[2];

    expect(clearBtn?.hidden).toBe(true);

    if (input) {
      input.value = "ㄱㅂ";
      input.trigger("input");
    }
    expect(clearBtn?.hidden).toBe(false);
    expect(onInput).toHaveBeenLastCalledWith("ㄱㅂ");

    clearBtn?.trigger("click");
    expect(input?.value).toBe("");
    expect(clearBtn?.hidden).toBe(true);
    expect(onInput).toHaveBeenLastCalledWith("");
  });

  it("renders color swatches and updates aria-pressed on selection", () => {
    const created = stubFakeDocument();
    const onSelect = vi.fn();

    createColorSwatches({
      selectedColor: "#3EA6FF",
      onSelect,
    });

    const container = created[0];
    expect(container?.children).toHaveLength(8);
    expect(container?.children[0]?.getAttribute("aria-pressed")).toBe("true");
    expect(container?.children[1]?.getAttribute("aria-pressed")).toBe("false");

    container?.children[1]?.trigger("click");
    expect(container?.children[0]?.getAttribute("aria-pressed")).toBe("false");
    expect(container?.children[1]?.getAttribute("aria-pressed")).toBe("true");
    expect(onSelect).toHaveBeenCalledWith("#34D399");
  });

  it("renders today badge with 오늘 +N text and aria label", () => {
    const created = stubFakeDocument();
    createTodayBadge({ count: 3 });

    const badge = created[0];
    expect(badge?.className).toBe("ts-today-badge");
    expect(badge?.textContent).toBe("오늘 +3");
    expect(badge?.dataset.todayCount).toBe("3");
    expect(badge?.getAttribute("aria-label")).toBe("오늘 신규 동영상 3개");
  });
});
