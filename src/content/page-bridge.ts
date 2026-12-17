import {
  isPageBridgeAction,
  PAGE_BRIDGE_ACTION_ATTR,
  PAGE_BRIDGE_READY_ATTR,
  PAGE_BRIDGE_REQUEST_EVENT,
  PAGE_BRIDGE_RESPONSE_ATTR,
} from "./page-bridge-protocol";
import {
  createDirectYouTubePageReader,
  type YouTubePageReader,
} from "./youtube-dom";

function isBridgeElement(value: unknown): value is Element {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return (
    typeof Reflect.get(value, "getAttribute") === "function" &&
    typeof Reflect.get(value, "setAttribute") === "function" &&
    typeof Reflect.get(value, "removeAttribute") === "function"
  );
}

function resolveEventTargetElement(event: Event): Element | null {
  if (typeof event.composedPath === "function") {
    const path = event.composedPath();
    const first = path[0];
    if (isBridgeElement(first)) {
      return first;
    }
  }
  return isBridgeElement(event.target) ? event.target : null;
}

/**
 * Installs the lightweight Chrome `MAIN`-world listener that extracts YouTube Polymer metadata over synchronous DOM events.
 */
export function installYouTubePageBridge(
  doc: Document = document,
  win: Window = window,
  reader: YouTubePageReader = createDirectYouTubePageReader(),
): () => void {
  let domReadyListenerAttached = false;

  const markReady = (): void => {
    doc.documentElement?.setAttribute(PAGE_BRIDGE_READY_ATTR, "1");
  };

  if (doc.documentElement) {
    markReady();
  } else {
    domReadyListenerAttached = true;
    doc.addEventListener("DOMContentLoaded", markReady, { once: true });
  }

  const onBridgeRequest = (event: Event): void => {
    const target = resolveEventTargetElement(event);
    if (!target) {
      return;
    }

    const actionRaw = target.getAttribute(PAGE_BRIDGE_ACTION_ATTR);
    target.removeAttribute(PAGE_BRIDGE_ACTION_ATTR);
    if (!isPageBridgeAction(actionRaw)) {
      return;
    }

    let serializedResponse = "";
    try {
      switch (actionRaw) {
        case "channels_feed_initial_data":
          serializedResponse = JSON.stringify(
            reader.readChannelsFeedInitialData(doc, win),
          );
          break;
        case "renderer_channel":
          serializedResponse = JSON.stringify(
            reader.readChannelFromRenderer(target),
          );
          break;
        case "watch_channel":
          serializedResponse = JSON.stringify(reader.readWatchChannelData(doc));
          break;
        case "browse_channel":
          serializedResponse = JSON.stringify(
            reader.readBrowseChannelData(doc),
          );
          break;
        case "guide_subscriptions_endpoint":
          serializedResponse = reader.hasSubscriptionsGuideEndpoint(target)
            ? "1"
            : "0";
          break;
      }
    } catch {
      serializedResponse = "";
    }

    if (serializedResponse.length > 0) {
      target.setAttribute(PAGE_BRIDGE_RESPONSE_ATTR, serializedResponse);
    }
  };

  doc.addEventListener(PAGE_BRIDGE_REQUEST_EVENT, onBridgeRequest);

  return () => {
    doc.removeEventListener(PAGE_BRIDGE_REQUEST_EVENT, onBridgeRequest);
    if (domReadyListenerAttached) {
      doc.removeEventListener("DOMContentLoaded", markReady);
    }
    doc.documentElement?.removeAttribute(PAGE_BRIDGE_READY_ATTR);
  };
}

if (
  typeof document !== "undefined" &&
  typeof window !== "undefined" &&
  Reflect.get(globalThis, "__TUBESHELF_DISABLE_AUTO_PAGE_BRIDGE__") !== true
) {
  installYouTubePageBridge(document, window);
}
