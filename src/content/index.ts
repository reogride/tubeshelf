import {
  createContentStateStore,
  createLogger,
  type RuntimeMessage,
  type RuntimeResponse,
  registerRuntimeMessageHandler,
  t,
} from "../shared";
import { createToastController } from "../ui";
import {
  type CollectorController,
  createCollectorController,
} from "./collector";
import { createInlineControlsController } from "./inline-controls";
import { createLauncherController } from "./launcher";
import { createYouTubeLifecycleHub } from "./page-lifecycle";
import { createSidebarController } from "./sidebar";
import { runSubscriptionSync } from "./sync";

const logger = createLogger("content");

let isSyncRunning = false;

async function handleContentMessage(
  message: RuntimeMessage,
  launcherController: ReturnType<typeof createLauncherController>,
  collectorController: CollectorController,
  toast: ReturnType<typeof createToastController>,
): Promise<RuntimeResponse | undefined> {
  switch (message.type) {
    case "TUBESHELF_TRIGGER_SYNC": {
      if (isSyncRunning) {
        return {
          ok: true,
          type: "TUBESHELF_TRIGGER_SYNC",
          result: { status: "skipped", reason: "already_running" },
        };
      }
      isSyncRunning = true;
      try {
        const result = await runSubscriptionSync({ toast });
        return {
          ok: true,
          type: "TUBESHELF_TRIGGER_SYNC",
          result,
        };
      } catch (error) {
        const rawErr =
          error instanceof Error ? error.message : "Subscription sync failed";
        await logger.error("Subscription sync threw an error", {
          error: rawErr,
        });
        return {
          ok: false,
          error: t("errSyncFailed"),
        };
      } finally {
        isSyncRunning = false;
      }
    }
    case "TUBESHELF_TOGGLE_LAUNCHER":
      launcherController.toggle();
      return { ok: true, type: "TUBESHELF_TOGGLE_LAUNCHER" };
    case "TUBESHELF_COLLECT_PAGE_VIDEOS":
      return {
        ok: true,
        type: "TUBESHELF_COLLECT_PAGE_VIDEOS",
        snapshot: collectorController.collectSnapshot(),
      };
    default:
      return undefined;
  }
}

function initContent(): void {
  if (document.documentElement.dataset.tubeshelfReady === "true") {
    return;
  }
  document.documentElement.dataset.tubeshelfReady = "true";

  const stateStore = createContentStateStore();
  const toast = createToastController();
  const lifecycleHub = createYouTubeLifecycleHub();
  const sidebarController = createSidebarController({
    stateStore,
    lifecycleHub,
  });
  const inlineControlsController = createInlineControlsController({
    stateStore,
    toast,
    lifecycleHub,
  });
  const launcherController = createLauncherController({
    stateStore,
    toast,
    lifecycleHub,
  });
  const collectorController = createCollectorController({
    stateStore,
    toast,
    lifecycleHub,
  });

  sidebarController.start();
  inlineControlsController.start();
  launcherController.start();
  collectorController.start();

  void stateStore.start().catch((error) => {
    void logger.warn("Failed to load initial TubeShelf state in content", {
      error: error instanceof Error ? error.message : String(error),
    });
  });

  registerRuntimeMessageHandler((message) => {
    switch (message.type) {
      case "TUBESHELF_TRIGGER_SYNC":
      case "TUBESHELF_TOGGLE_LAUNCHER":
      case "TUBESHELF_COLLECT_PAGE_VIDEOS":
        return handleContentMessage(
          message,
          launcherController,
          collectorController,
          toast,
        );
      default:
        return undefined;
    }
  });
}

initContent();
