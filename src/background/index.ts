import { createBrowserBackgroundRuntime } from "../shared";
import { createBackgroundCoordinator } from "./coordinator";

const runtime = createBrowserBackgroundRuntime();
const coordinator = createBackgroundCoordinator({ runtime });

runtime.runtime.onInstalled(() => coordinator.handleInstalled());

runtime.runtime.onMessage((rawMessage: unknown) =>
  coordinator.handleMessage(rawMessage),
);

runtime.tabs.onUpdated((tabId, changeInfo, tab) =>
  coordinator.handleTabUpdated(tabId, changeInfo, tab),
);

runtime.tabs.onRemoved((tabId) => coordinator.handleTabRemoved(tabId));

runtime.commands.onCommand((command) => coordinator.handleCommand(command));
