import { describe, expect, it } from "vitest";
import { runSubscriptionSync } from "../src/content/sync";
import { createDefaultState, type ScannedChannel } from "../src/domain";
import { type Logger, t } from "../src/shared";
import type { ToastController } from "../src/ui";

function createFakeSyncDom(options: {
  pathname: string;
  renderers?: Array<{
    href?: string;
    name?: string;
    handle?: string;
    avatarSrc?: string;
  }>;
  scrollHeights?: number[];
}) {
  const scrollHeights = [...(options.scrollHeights ?? [1000])];
  const scrollTarget = {
    scrollTop: 0,
    get scrollHeight() {
      return scrollHeights.length > 1
        ? (scrollHeights.shift() ?? 1000)
        : (scrollHeights[0] ?? 1000);
    },
  };

  const rendererElements = (options.renderers ?? []).map((item) => {
    const mainAnchor = {
      getAttribute: (name: string) =>
        name === "href" ? (item.href ?? null) : null,
      textContent: item.name ?? "",
    };
    const ucAnchor = item.href?.includes("/channel/UC") ? mainAnchor : null;
    const titleNode = { textContent: item.name ?? "" };
    const handleNode = { textContent: item.handle ?? "" };
    const imgNode = {
      currentSrc: item.avatarSrc ?? "",
      getAttribute: (name: string) =>
        name === "src" ? (item.avatarSrc ?? null) : null,
    };
    return {
      querySelector: (selector: string) => {
        if (selector.includes("a#main-link")) return mainAnchor;
        if (selector.includes("a[href*='/channel/UC']")) return ucAnchor;
        if (selector.includes("#channel-title")) return titleNode;
        if (selector.includes("#subscribers")) return handleNode;
        if (selector.includes("img#img")) return imgNode;
        return null;
      },
    };
  });

  const doc = {
    scrollingElement: scrollTarget,
    documentElement: scrollTarget,
    body: scrollTarget,
    querySelectorAll: (selector: string) => {
      if (selector.includes("ytd-channel-renderer")) {
        return rendererElements;
      }
      return [];
    },
    querySelector: () => null,
  } as unknown as Document;

  const win = {
    location: {
      pathname: options.pathname,
      href: `https://www.youtube.com${options.pathname}`,
    },
    scrollTo: () => {},
    setTimeout: (cb: () => void, ms?: number) => setTimeout(cb, ms),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
  } as unknown as Window;

  return { doc, win };
}

function createNoopLogger(): Logger {
  return {
    error: async () => {},
    warn: async () => {},
    info: async () => {},
    debug: async () => {},
    trace: async () => {},
  };
}

describe("subscription sync controller", () => {
  it("skips immediately when not on /feed/channels", async () => {
    const { doc, win } = createFakeSyncDom({ pathname: "/watch" });
    const res = await runSubscriptionSync({
      doc,
      win,
      logger: createNoopLogger(),
    });
    expect(res).toEqual({ status: "skipped", reason: "not_channels_page" });
  });

  it("merges initial data and DOM renderers, settles scroll loop, and reconciles with background", async () => {
    const { doc, win } = createFakeSyncDom({
      pathname: "/feed/channels",
      scrollHeights: [1000, 1800, 1800, 1800, 1800],
      renderers: [
        {
          href: "/@domonly",
          name: "DOM Only",
          handle: "@domonly",
        },
        {
          href: "/channel/UC_dom_001",
          name: "DOM Channel",
          handle: "@dom",
        },
      ],
    });

    const initialChannels: ScannedChannel[] = [
      {
        id: "UC_init_001",
        name: "Init Channel",
        handle: "@domonly",
        url: "https://www.youtube.com/@domonly",
        avatarUrl: "",
      },
    ];

    const toasts: string[] = [];
    const toast: ToastController = {
      show: (m) => toasts.push(m),
      showProgress: (m) => toasts.push(m),
      updateProgress: (m) => toasts.push(m),
      complete: (m) => toasts.push(m),
      dismiss: () => {},
    };

    const reconciledPayloads: ScannedChannel[][] = [];
    const res = await runSubscriptionSync({
      doc,
      win,
      toast,
      logger: createNoopLogger(),
      settleIntervalMs: 1,
      maxIdleRounds: 2,
      now: () => new Date("2026-12-08T12:00:00.000Z"),
      pageReader: {
        readChannelsFeedInitialData: () => initialChannels,
        readChannelFromRenderer: () => null,
        readWatchChannelData: () => null,
        readBrowseChannelData: () => null,
        hasSubscriptionsGuideEndpoint: () => false,
      },
      transport: async (msg) => {
        if (msg.type === "TUBESHELF_RECONCILE_SYNC") {
          reconciledPayloads.push([...msg.scanned]);
          return {
            ok: true,
            type: "TUBESHELF_RECONCILE_SYNC",
            added: 2,
            removed: 0,
            updated: 0,
            total: 2,
          };
        }
        return {
          ok: true,
          type: "TUBESHELF_GET_STATE",
          state: createDefaultState(),
        };
      },
    });

    expect(res).toEqual({
      status: "completed",
      added: 2,
      removed: 0,
      updated: 0,
      total: 2,
    });
    expect(reconciledPayloads[0]?.map((c) => c.id)).toEqual([
      "UC_init_001",
      "UC_dom_001",
    ]);
    expect(toasts.at(-1)).toBe(t("syncCompleted", [2, 2, 0]));
  });

  it("aborts cleanly when user cancels via progress toast", async () => {
    const { doc, win } = createFakeSyncDom({ pathname: "/feed/channels" });
    const toasts: string[] = [];
    const abortCallbacks: Array<() => void> = [];

    const toast: ToastController = {
      show: (m) => toasts.push(m),
      showProgress: (m, onAbort) => {
        toasts.push(m);
        abortCallbacks.push(onAbort);
      },
      updateProgress: (m) => toasts.push(m),
      complete: (m) => toasts.push(m),
      dismiss: () => {},
    };

    const syncPromise = runSubscriptionSync({
      doc,
      win,
      toast,
      logger: createNoopLogger(),
      settleIntervalMs: 50,
      pageReader: {
        readChannelsFeedInitialData: () => [],
        readChannelFromRenderer: () => null,
        readWatchChannelData: () => null,
        readBrowseChannelData: () => null,
        hasSubscriptionsGuideEndpoint: () => false,
      },
    });

    await new Promise((resolve) => setTimeout(resolve, 1));
    abortCallbacks[0]?.();

    const res = await syncPromise;
    expect(res).toEqual({ status: "skipped", reason: "aborted" });
    expect(toasts.at(-1)).toBe(t("syncAborted"));
  });

  it("handles empty scan and reconcile errors safely", async () => {
    const { doc, win } = createFakeSyncDom({ pathname: "/feed/channels" });
    const toasts: string[] = [];
    const toast: ToastController = {
      show: (m) => toasts.push(m),
      showProgress: (m) => toasts.push(m),
      updateProgress: (m) => toasts.push(m),
      complete: (m) => toasts.push(m),
      dismiss: () => {},
    };

    const emptyRes = await runSubscriptionSync({
      doc,
      win,
      toast,
      logger: createNoopLogger(),
      settleIntervalMs: 1,
      maxIdleRounds: 1,
      pageReader: {
        readChannelsFeedInitialData: () => [],
        readChannelFromRenderer: () => null,
        readWatchChannelData: () => null,
        readBrowseChannelData: () => null,
        hasSubscriptionsGuideEndpoint: () => false,
      },
    });
    expect(emptyRes).toEqual({ status: "skipped", reason: "empty_scan" });
    expect(toasts.at(-1)).toBe(t("syncEmpty"));

    await expect(
      runSubscriptionSync({
        doc,
        win,
        toast,
        logger: createNoopLogger(),
        settleIntervalMs: 1,
        maxIdleRounds: 1,
        pageReader: {
          readChannelsFeedInitialData: () => [
            {
              id: "UC_fail_001",
              name: "Fail",
              handle: "@fail",
              url: "https://www.youtube.com/@fail",
              avatarUrl: "",
            },
          ],
          readChannelFromRenderer: () => null,
          readWatchChannelData: () => null,
          readBrowseChannelData: () => null,
          hasSubscriptionsGuideEndpoint: () => false,
        },
        transport: async () => ({
          ok: false,
          error: "Disk full",
        }),
      }),
    ).rejects.toThrow("Disk full");
    expect(toasts.at(-1)).toBe(t("syncSaveFailed", "Disk full"));
  });
});
