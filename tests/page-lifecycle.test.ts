import { afterEach, describe, expect, it, vi } from "vitest";
import { createYouTubeLifecycleHub } from "../src/content/page-lifecycle";
import { createYouTubePageReader } from "../src/content/youtube-dom";

interface RecordedObserver {
  callback: MutationCallback;
  target: unknown;
  options: MutationObserverInit | undefined;
  disconnected: boolean;
}

describe("youtube lifecycle hub and semantic page reader", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shares single MutationObservers, ignores internal mutations, detects removed TubeShelf nodes, and keeps independent debounces", async () => {
    const observers: RecordedObserver[] = [];

    class FakeMutationObserver {
      private record: RecordedObserver;
      constructor(callback: MutationCallback) {
        this.record = {
          callback,
          target: null,
          options: undefined,
          disconnected: false,
        };
        observers.push(this.record);
      }
      observe(target: Node, options?: MutationObserverInit): void {
        this.record.target = target;
        this.record.options = options;
      }
      disconnect(): void {
        this.record.disconnected = true;
      }
      takeRecords(): MutationRecord[] {
        return [];
      }
    }

    vi.stubGlobal("MutationObserver", FakeMutationObserver);

    const listeners = new Map<string, Set<() => void>>();
    const docEl = {
      attributes: new Map<string, string>(),
      hasAttribute: (k: string) => docEl.attributes.has(k),
    };
    const body = { id: "body" };
    const doc = {
      body,
      documentElement: docEl,
      querySelector: () => null,
    } as unknown as Document;

    const win = {
      addEventListener: (type: string, fn: () => void) => {
        const set = listeners.get(type) ?? new Set<() => void>();
        set.add(fn);
        listeners.set(type, set);
      },
      removeEventListener: (type: string, fn: () => void) => {
        listeners.get(type)?.delete(fn);
      },
      setTimeout: (cb: () => void, ms?: number) => setTimeout(cb, ms),
      clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    } as unknown as Window;

    const hub = createYouTubeLifecycleHub({ doc, win });

    let countFast = 0;
    let countSlow = 0;
    const themes: string[] = [];
    let navCount = 0;

    const unsubFast = hub.onDomMutation(
      () => {
        countFast += 1;
      },
      { debounceMs: 10 },
    );
    const unsubSlow = hub.onDomMutation(
      () => {
        countSlow += 1;
      },
      { debounceMs: 35 },
    );
    const unsubTheme = hub.onThemeChange((theme) => {
      themes.push(theme);
    });
    const unsubNav = hub.onNavigateFinish(() => {
      navCount += 1;
    });

    // Only 1 body observer, 1 theme observer, and 1 yt-navigate-finish listener
    expect(observers).toHaveLength(2);
    expect(listeners.get("yt-navigate-finish")?.size).toBe(1);

    const domObserver = observers[0];
    const themeObserver = observers[1];
    if (!domObserver || !themeObserver) {
      throw new Error("Expected observers");
    }

    // Mutation inside TubeShelf own root is ignored
    const ownRoot = { id: "tubeshelf-sidebar-root", parentElement: body };
    const ownChild = { id: "child", parentElement: ownRoot };
    const emptyNodes = [] as unknown as NodeList;
    domObserver.callback(
      [
        {
          target: ownChild as unknown as Node,
          addedNodes: emptyNodes,
          removedNodes: emptyNodes,
        } as unknown as MutationRecord,
      ],
      {} as MutationObserver,
    );
    await new Promise((resolve) => setTimeout(resolve, 45));
    expect(countFast).toBe(0);
    expect(countSlow).toBe(0);

    // Removal of a TubeShelf node IS NOT ignored so controllers re-mount
    domObserver.callback(
      [
        {
          target: body as unknown as Node,
          addedNodes: emptyNodes,
          removedNodes: [ownRoot] as unknown as NodeList,
        } as unknown as MutationRecord,
      ],
      {} as MutationObserver,
    );
    await new Promise((resolve) => setTimeout(resolve, 18));
    expect(countFast).toBe(1);
    expect(countSlow).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(countSlow).toBe(1);

    // Theme & navigate events broadcast to subscribers
    docEl.attributes.set("dark", "");
    themeObserver.callback([], {} as MutationObserver);
    expect(themes).toEqual(["dark"]);

    for (const fn of listeners.get("yt-navigate-finish") ?? []) {
      fn();
    }
    expect(navCount).toBe(1);

    // Disconnecting all subscribers cleans up observers and window listener
    unsubFast();
    unsubSlow();
    unsubTheme();
    unsubNav();
    expect(domObserver.disconnected).toBe(true);
    expect(themeObserver.disconnected).toBe(true);
    expect(listeners.get("yt-navigate-finish")?.size).toBe(0);

    hub.dispose();
  });

  it("structurally detects FEsubscriptions/FEchannels endpoints even with cyclic Polymer objects", () => {
    const reader = createYouTubePageReader();

    const cyclic: Record<string, unknown> = {
      title: "Subscriptions",
    };
    cyclic.self = cyclic;
    cyclic.nested = {
      browseEndpoint: { browseId: "FEsubscriptions" },
    };

    const section = {
      wrappedJSObject: {
        data: cyclic,
      },
    } as unknown as Element;

    expect(reader.hasSubscriptionsGuideEndpoint(section)).toBe(true);

    const unrelatedCyclic: Record<string, unknown> = {
      browseEndpoint: { browseId: "FEwhat_to_watch" },
    };
    unrelatedCyclic.self = unrelatedCyclic;
    expect(
      reader.hasSubscriptionsGuideEndpoint({
        __data: { data: unrelatedCyclic },
      } as unknown as Element),
    ).toBe(false);
  });
});
