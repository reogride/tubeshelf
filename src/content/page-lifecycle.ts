import { detectYouTubeTheme, type TubeShelfTheme } from "../ui";

const DEFAULT_MUTATION_DEBOUNCE_MS = 80;
const TUBESHELF_ROOT_IDS = new Set([
  "tubeshelf-sidebar-root",
  "tubeshelf-inline-controls",
  "tubeshelf-classify-popover",
  "tubeshelf-collector-bar",
  "tubeshelf-collector-popover",
  "tubeshelf-launcher-root",
]);
const TUBESHELF_CLASSES = [
  "tubeshelf-root",
  "tubeshelf-toast-root",
  "ts-card-select-wrap",
];

export interface YouTubeLifecycleHubOptions {
  doc?: Document;
  win?: Window;
  detectTheme?: () => TubeShelfTheme;
}

export interface YouTubeLifecycleHub {
  onDomMutation(
    listener: () => void,
    options?: { debounceMs?: number },
  ): () => void;
  onThemeChange(listener: (theme: TubeShelfTheme) => void): () => void;
  onNavigateFinish(listener: () => void): () => void;
  dispose(): void;
}

function hasTubeShelfMarker(node: unknown): boolean {
  if (typeof node !== "object" || node === null) {
    return false;
  }
  const id = Reflect.get(node, "id");
  if (typeof id === "string" && TUBESHELF_ROOT_IDS.has(id)) {
    return true;
  }
  const classList = Reflect.get(node, "classList");
  if (typeof classList === "object" && classList !== null) {
    const contains = Reflect.get(classList, "contains");
    if (typeof contains === "function") {
      for (const cls of TUBESHELF_CLASSES) {
        if (Reflect.apply(contains, classList, [cls]) === true) {
          return true;
        }
      }
    }
  }
  const hasAttr = Reflect.get(node, "hasAttribute");
  if (
    typeof hasAttr === "function" &&
    Reflect.apply(hasAttr, node, ["data-tubeshelf-video-id"]) === true
  ) {
    return true;
  }
  return false;
}

function isTubeShelfNode(node: unknown): boolean {
  let current: unknown = node;
  let steps = 0;
  while (current !== null && current !== undefined && steps < 32) {
    if (hasTubeShelfMarker(current)) {
      return true;
    }
    const parent =
      Reflect.get(current, "parentElement") ??
      Reflect.get(current, "parentNode");
    current = parent;
    steps += 1;
  }
  return false;
}

function shouldIgnoreMutations(mutations: readonly MutationRecord[]): boolean {
  if (mutations.length === 0) {
    return true;
  }

  return mutations.every((mutation) => {
    const removed = mutation.removedNodes
      ? Array.from(mutation.removedNodes)
      : [];
    if (removed.some((node) => isTubeShelfNode(node))) {
      return false;
    }

    if (isTubeShelfNode(mutation.target)) {
      return true;
    }

    const added = mutation.addedNodes ? Array.from(mutation.addedNodes) : [];
    return (
      removed.length === 0 &&
      added.length > 0 &&
      added.every((node) => isTubeShelfNode(node))
    );
  });
}

interface DomMutationSubscriber {
  listener: () => void;
  debounceMs: number;
  timer: number | null;
}

/**
 * Consolidates YouTube SPA lifecycle listeners into one body MutationObserver, one dark-theme observer, and one navigate hook.
 */
export function createYouTubeLifecycleHub(
  options?: YouTubeLifecycleHubOptions,
): YouTubeLifecycleHub {
  const doc = options?.doc ?? document;
  const win = options?.win ?? window;
  const detectTheme = options?.detectTheme ?? (() => detectYouTubeTheme(doc));

  const domSubscribers = new Set<DomMutationSubscriber>();
  const themeSubscribers = new Set<(theme: TubeShelfTheme) => void>();
  const navigateSubscribers = new Set<() => void>();

  let domObserver: MutationObserver | null = null;
  let themeObserver: MutationObserver | null = null;
  let navigateAttached = false;

  const handleNavigateFinish = (): void => {
    for (const listener of [...navigateSubscribers]) {
      listener();
    }
  };

  function scheduleDomSubscriber(sub: DomMutationSubscriber): void {
    if (sub.timer !== null) {
      return;
    }
    sub.timer = win.setTimeout(() => {
      sub.timer = null;
      if (domSubscribers.has(sub)) {
        sub.listener();
      }
    }, sub.debounceMs);
  }

  function ensureDomObserver(): void {
    if (domObserver || typeof MutationObserver === "undefined") {
      return;
    }
    const observeTarget = doc.body ?? doc.documentElement;
    if (!observeTarget) {
      return;
    }
    domObserver = new MutationObserver((mutations) => {
      if (shouldIgnoreMutations(mutations)) {
        return;
      }
      for (const sub of [...domSubscribers]) {
        scheduleDomSubscriber(sub);
      }
    });
    domObserver.observe(observeTarget, { childList: true, subtree: true });
  }

  function maybeDisconnectDomObserver(): void {
    if (domSubscribers.size === 0 && domObserver) {
      domObserver.disconnect();
      domObserver = null;
    }
  }

  function ensureThemeObserver(): void {
    if (themeObserver || typeof MutationObserver === "undefined") {
      return;
    }
    themeObserver = new MutationObserver(() => {
      const theme = detectTheme();
      for (const listener of [...themeSubscribers]) {
        listener(theme);
      }
    });
    themeObserver.observe(doc.documentElement, {
      attributes: true,
      attributeFilter: ["dark"],
    });
  }

  function maybeDisconnectThemeObserver(): void {
    if (themeSubscribers.size === 0 && themeObserver) {
      themeObserver.disconnect();
      themeObserver = null;
    }
  }

  function ensureNavigateListener(): void {
    if (navigateAttached) {
      return;
    }
    navigateAttached = true;
    win.addEventListener("yt-navigate-finish", handleNavigateFinish);
  }

  function maybeRemoveNavigateListener(): void {
    if (navigateSubscribers.size === 0 && navigateAttached) {
      win.removeEventListener("yt-navigate-finish", handleNavigateFinish);
      navigateAttached = false;
    }
  }

  function onDomMutation(
    listener: () => void,
    subOptions?: { debounceMs?: number },
  ): () => void {
    const sub: DomMutationSubscriber = {
      listener,
      debounceMs: subOptions?.debounceMs ?? DEFAULT_MUTATION_DEBOUNCE_MS,
      timer: null,
    };
    domSubscribers.add(sub);
    ensureDomObserver();

    return () => {
      if (sub.timer !== null) {
        win.clearTimeout(sub.timer);
        sub.timer = null;
      }
      domSubscribers.delete(sub);
      maybeDisconnectDomObserver();
    };
  }

  function onThemeChange(
    listener: (theme: TubeShelfTheme) => void,
  ): () => void {
    themeSubscribers.add(listener);
    ensureThemeObserver();

    return () => {
      themeSubscribers.delete(listener);
      maybeDisconnectThemeObserver();
    };
  }

  function onNavigateFinish(listener: () => void): () => void {
    navigateSubscribers.add(listener);
    ensureNavigateListener();

    return () => {
      navigateSubscribers.delete(listener);
      maybeRemoveNavigateListener();
    };
  }

  function dispose(): void {
    for (const sub of domSubscribers) {
      if (sub.timer !== null) {
        win.clearTimeout(sub.timer);
        sub.timer = null;
      }
    }
    domSubscribers.clear();
    themeSubscribers.clear();
    navigateSubscribers.clear();
    maybeDisconnectDomObserver();
    maybeDisconnectThemeObserver();
    maybeRemoveNavigateListener();
  }

  return {
    onDomMutation,
    onThemeChange,
    onNavigateFinish,
    dispose,
  };
}
