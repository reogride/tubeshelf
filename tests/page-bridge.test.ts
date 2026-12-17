import { afterEach, describe, expect, it, vi } from "vitest";
import { installYouTubePageBridge } from "../src/content/page-bridge";
import {
  PAGE_BRIDGE_ACTION_ATTR,
  PAGE_BRIDGE_READY_ATTR,
  PAGE_BRIDGE_REQUEST_EVENT,
  PAGE_BRIDGE_RESPONSE_ATTR,
} from "../src/content/page-bridge-protocol";
import {
  createYouTubePageReader,
  type YouTubePageReader,
} from "../src/content/youtube-dom";
import type { ScannedChannel } from "../src/domain";

const CH_FEED_1 = "UC1111111111111111111111";
const CH_RENDERER = "UC2222222222222222222222";
const CH_WATCH = "UC3333333333333333333333";
const CH_BROWSE = "UC4444444444444444444444";

interface FakeDomHarness {
  doc: Document;
  win: Window;
  rootEl: Element;
  rendererEl: Element;
  guideSectionEl: Element;
  dispatchCount: () => number;
}

class FakeElement {
  private readonly attrs = new Map<string, string>();
  readonly tagName = "DIV";
  parentElement: FakeElement | null = null;
  ownerDocument: Document | null = null;
  style = {};
  textContent = "";

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  removeAttribute(name: string): void {
    this.attrs.delete(name);
  }

  hasAttribute(name: string): boolean {
    return this.attrs.has(name);
  }

  dispatchEvent = (_event: Event): boolean => {
    return true;
  };
}

function createFakeDomHarness(): FakeDomHarness {
  const docListeners = new Map<string, Array<(event: Event) => void>>();
  let eventsDispatched = 0;

  const rootEl = new FakeElement();
  const rendererEl = new FakeElement();
  rendererEl.parentElement = rootEl;
  const guideSectionEl = new FakeElement();
  guideSectionEl.parentElement = rootEl;

  const doc = {
    documentElement: rootEl as unknown as Element,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: (
      type: string,
      listener: EventListenerOrEventListenerObject,
    ) => {
      if (typeof listener !== "function") {
        return;
      }
      const list = docListeners.get(type) ?? [];
      list.push(listener as (event: Event) => void);
      docListeners.set(type, list);
    },
    removeEventListener: (
      type: string,
      listener: EventListenerOrEventListenerObject,
    ) => {
      if (typeof listener !== "function") {
        return;
      }
      const list = docListeners.get(type);
      if (!list) {
        return;
      }
      docListeners.set(
        type,
        list.filter((item) => item !== listener),
      );
    },
  } as unknown as Document;

  rootEl.ownerDocument = doc;
  rendererEl.ownerDocument = doc;
  guideSectionEl.ownerDocument = doc;

  const attachDispatch = (el: FakeElement): void => {
    el.dispatchEvent = (event: Event): boolean => {
      eventsDispatched += 1;
      const syntheticEvent = {
        target: el,
        composedPath: () => [el, rootEl, doc],
        type: event.type,
      } as unknown as Event;
      const listeners = docListeners.get(event.type) ?? [];
      for (const listener of [...listeners]) {
        listener(syntheticEvent);
      }
      return true;
    };
  };

  attachDispatch(rootEl);
  attachDispatch(rendererEl);
  attachDispatch(guideSectionEl);

  const win = {} as Window;

  return {
    doc,
    win,
    rootEl: rootEl as unknown as Element,
    rendererEl: rendererEl as unknown as Element,
    guideSectionEl: guideSectionEl as unknown as Element,
    dispatchCount: () => eventsDispatched,
  };
}

describe("Chrome MAIN-world YouTubePageReader bridge", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("bridges all 5 YouTubePageReader operations cleanly and removes temporary DOM attributes", () => {
    const harness = createFakeDomHarness();
    const reader = createYouTubePageReader();

    const feedChannel: ScannedChannel = {
      id: CH_FEED_1,
      name: "Feed Channel",
      handle: "@feed",
      url: "https://www.youtube.com/@feed",
      avatarUrl: "https://yt3.ggpht.com/feed.jpg",
    };
    const rendererChannel: ScannedChannel = {
      id: CH_RENDERER,
      name: "Renderer Channel",
      handle: "@renderer",
      url: "https://www.youtube.com/@renderer",
      avatarUrl: "https://yt3.ggpht.com/renderer.jpg",
    };
    const watchChannel: ScannedChannel = {
      id: CH_WATCH,
      name: "Watch Channel",
      handle: "@watch",
      url: "https://www.youtube.com/@watch",
      avatarUrl: "https://yt3.ggpht.com/watch.jpg",
    };
    const browseChannel: ScannedChannel = {
      id: CH_BROWSE,
      name: "Browse Channel",
      handle: "@browse",
      url: "https://www.youtube.com/@browse",
      avatarUrl: "https://yt3.ggpht.com/browse.jpg",
    };

    const mainWorldReader: YouTubePageReader = {
      readChannelsFeedInitialData: () => [feedChannel],
      readChannelFromRenderer: (el) =>
        el === harness.rendererEl ? rendererChannel : null,
      readWatchChannelData: () => watchChannel,
      readBrowseChannelData: () => browseChannel,
      hasSubscriptionsGuideEndpoint: (el) => el === harness.guideSectionEl,
    };

    const dispose = installYouTubePageBridge(
      harness.doc,
      harness.win,
      mainWorldReader,
    );

    expect(harness.rootEl.getAttribute(PAGE_BRIDGE_READY_ATTR)).toBe("1");

    expect(
      reader.readChannelsFeedInitialData(harness.doc, harness.win),
    ).toEqual([feedChannel]);
    expect(reader.readChannelFromRenderer(harness.rendererEl)).toEqual(
      rendererChannel,
    );
    expect(reader.readWatchChannelData(harness.doc)).toEqual(watchChannel);
    expect(reader.readBrowseChannelData(harness.doc)).toEqual(browseChannel);
    expect(reader.hasSubscriptionsGuideEndpoint(harness.guideSectionEl)).toBe(
      true,
    );
    expect(reader.hasSubscriptionsGuideEndpoint(harness.rendererEl)).toBe(
      false,
    );

    for (const el of [
      harness.rootEl,
      harness.rendererEl,
      harness.guideSectionEl,
    ]) {
      expect(el.getAttribute(PAGE_BRIDGE_ACTION_ATTR)).toBeNull();
      expect(el.getAttribute(PAGE_BRIDGE_RESPONSE_ATTR)).toBeNull();
    }

    dispose();
    expect(harness.rootEl.getAttribute(PAGE_BRIDGE_READY_ATTR)).toBeNull();
  });

  it("does not dispatch bridge events when Firefox/no-bridge document lacks ready marker", () => {
    const harness = createFakeDomHarness();
    const reader = createYouTubePageReader();

    expect(
      reader.readChannelsFeedInitialData(harness.doc, harness.win),
    ).toEqual([]);
    expect(reader.readChannelFromRenderer(harness.rendererEl)).toBeNull();
    expect(reader.readWatchChannelData(harness.doc)).toBeNull();
    expect(reader.readBrowseChannelData(harness.doc)).toBeNull();
    expect(reader.hasSubscriptionsGuideEndpoint(harness.guideSectionEl)).toBe(
      false,
    );
    expect(harness.dispatchCount()).toBe(0);
  });

  it("rejects malformed bridge responses and sanitizes unsafe URLs", () => {
    const harness = createFakeDomHarness();
    const reader = createYouTubePageReader();

    harness.rootEl.setAttribute(PAGE_BRIDGE_READY_ATTR, "1");
    harness.doc.addEventListener(PAGE_BRIDGE_REQUEST_EVENT, (event) => {
      const target = event.target as Element | null;
      if (!target) {
        return;
      }
      const action = target.getAttribute(PAGE_BRIDGE_ACTION_ATTR);
      target.removeAttribute(PAGE_BRIDGE_ACTION_ATTR);
      if (action === "watch_channel") {
        target.setAttribute(
          PAGE_BRIDGE_RESPONSE_ATTR,
          JSON.stringify({
            id: "INVALID",
            name: "Bad",
            url: "javascript:alert(1)",
            avatarUrl: "javascript:alert(2)",
          }),
        );
      } else if (action === "browse_channel") {
        target.setAttribute(
          PAGE_BRIDGE_RESPONSE_ATTR,
          JSON.stringify({
            id: CH_BROWSE,
            name: "Safe Channel",
            handle: "@safe",
            url: "javascript:alert(1)",
            avatarUrl: "ftp://bad.example/img.png",
          }),
        );
      } else if (action === "channels_feed_initial_data") {
        target.setAttribute(PAGE_BRIDGE_RESPONSE_ATTR, "{not-valid-json");
      }
    });

    expect(reader.readWatchChannelData(harness.doc)).toBeNull();
    expect(
      reader.readChannelsFeedInitialData(harness.doc, harness.win),
    ).toEqual([]);
    expect(reader.readBrowseChannelData(harness.doc)).toEqual({
      id: CH_BROWSE,
      name: "Safe Channel",
      handle: "@safe",
      url: `https://www.youtube.com/channel/${CH_BROWSE}`,
      avatarUrl: "",
    });
  });

  it("supports deferred documentElement ready marking via DOMContentLoaded", () => {
    const loadedHandlers: Array<() => void> = [];
    const rootEl = new FakeElement();
    const doc = {
      documentElement: null as Element | null,
      addEventListener: (
        type: string,
        listener: EventListenerOrEventListenerObject,
      ) => {
        if (type === "DOMContentLoaded" && typeof listener === "function") {
          loadedHandlers.push(listener as () => void);
        }
      },
      removeEventListener: vi.fn(),
    } as unknown as Document;

    const dispose = installYouTubePageBridge(doc, {} as Window);
    expect(loadedHandlers).toHaveLength(1);

    (doc as { documentElement: Element | null }).documentElement =
      rootEl as unknown as Element;
    loadedHandlers[0]?.();
    expect(rootEl.getAttribute(PAGE_BRIDGE_READY_ATTR)).toBe("1");

    dispose();
    expect(rootEl.getAttribute(PAGE_BRIDGE_READY_ATTR)).toBeNull();
  });
});
