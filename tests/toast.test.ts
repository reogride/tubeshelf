import { afterEach, describe, expect, it, vi } from "vitest";
import { createToastController } from "../src/ui";

class FakeElement {
  tagName: string;
  className = "";
  textContent: string | null = "";
  hidden = false;
  type = "";
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  children: FakeElement[] = [];
  parentElement: FakeElement | null = null;
  listeners = new Map<string, Array<() => void>>();

  constructor(tagName: string) {
    this.tagName = tagName;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  append(...nodes: FakeElement[]): void {
    for (const node of nodes) {
      node.parentElement = this;
      this.children.push(node);
    }
  }

  appendChild(node: FakeElement): FakeElement {
    node.parentElement = this;
    this.children.push(node);
    return node;
  }

  addEventListener(event: string, cb: () => void): void {
    const existing = this.listeners.get(event) ?? [];
    existing.push(cb);
    this.listeners.set(event, existing);
  }

  click(): void {
    const handlers = this.listeners.get("click") ?? [];
    for (const handler of handlers) {
      handler();
    }
  }
}

describe("ToastController", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("handles 2-stage progress -> abort -> complete -> auto-dismiss lifecycle", () => {
    vi.useFakeTimers();

    const root = new FakeElement("body");
    vi.stubGlobal("document", {
      createElement: (tag: string) => new FakeElement(tag),
      documentElement: { hasAttribute: () => false },
      querySelector: () => null,
      body: root,
    });
    vi.stubGlobal("window", {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });

    const toast = createToastController({
      detectTheme: () => "dark",
    });

    const onAbort = vi.fn();
    toast.showProgress("구독 동기화 중... (0개 읽음)", onAbort);

    const container = root.children[0];
    const card = container?.children[0];
    const messageEl = card?.children[0];
    const abortBtn = card?.children[1];

    expect(container?.dataset.ytTheme).toBe("dark");
    expect(card?.hidden).toBe(false);
    expect(messageEl?.textContent).toBe("구독 동기화 중... (0개 읽음)");
    expect(abortBtn?.hidden).toBe(false);

    toast.updateProgress("구독 동기화 중... (12개 읽음)");
    expect(messageEl?.textContent).toBe("구독 동기화 중... (12개 읽음)");

    abortBtn?.click();
    expect(onAbort).toHaveBeenCalledTimes(1);

    toast.complete("동기화 완료 · 총 12개 (+2 추가, -0 삭제)", 3000);
    expect(messageEl?.textContent).toBe(
      "동기화 완료 · 총 12개 (+2 추가, -0 삭제)",
    );
    expect(abortBtn?.hidden).toBe(true);
    expect(card?.hidden).toBe(false);

    vi.advanceTimersByTime(3000);
    expect(card?.hidden).toBe(true);
  });
});
