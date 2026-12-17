import { isLogLevel, type LogLevel } from "../domain";
import {
  type BackupImportMode,
  formatSyncTriggerNotice,
  requestRuntime,
  t,
} from "../shared";
import { formatLogFilename, type PopupContext } from "./state";

/**
 * Binds events for the collapsible Settings, Backup & Logs drawer and returns toggle/cleanup handles.
 */
export function bindSettingsDrawerEvents(ctx: PopupContext): {
  setSettingsOpen: (open: boolean) => void;
  dispose: () => void;
} {
  const {
    doc,
    uiState,
    elements: ui,
    transport,
    logger,
    downloadFile,
    now,
    actions,
  } = ctx;

  function setSettingsOpen(open: boolean): void {
    uiState.settingsOpen = open;
    ui.settingsDrawer.hidden = !open;
    ui.controls.hidden = open;
    ui.body.hidden = open;
    ui.settingsToggleButton.setAttribute(
      "aria-expanded",
      open ? "true" : "false",
    );
  }

  ui.settingsToggleButton.addEventListener("click", () => {
    setSettingsOpen(!uiState.settingsOpen);
  });

  ui.settingsCloseButton.addEventListener("click", () => {
    setSettingsOpen(false);
  });

  const handleKeydown = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && uiState.settingsOpen) {
      event.preventDefault();
      setSettingsOpen(false);
    }
  };
  doc.addEventListener("keydown", handleKeydown);

  async function handleSyncClick(): Promise<void> {
    ui.headerSyncButton.disabled = true;
    ui.drawerSyncButton.disabled = true;
    ui.footerSyncButton.disabled = true;
    try {
      const result = await requestRuntime(
        { type: "TUBESHELF_TRIGGER_SYNC" },
        "errSyncRequestFailed",
        transport,
      );
      if (!result.ok) {
        actions.showStatus(result.error, "error");
        return;
      }

      const notice = formatSyncTriggerNotice(result.data.result);
      if (notice.completed) {
        await actions.refreshState();
        await actions.refreshLogUsage();
        void actions.refreshTodayRss(false);
      }
      actions.showStatus(
        notice.message,
        notice.tone === "error" ? "error" : "info",
      );
    } finally {
      ui.headerSyncButton.disabled = false;
      ui.drawerSyncButton.disabled = false;
      ui.footerSyncButton.disabled = false;
    }
  }

  ui.headerSyncButton.addEventListener("click", () => {
    void handleSyncClick();
  });
  ui.drawerSyncButton.addEventListener("click", () => {
    void handleSyncClick();
  });
  ui.footerSyncButton.addEventListener("click", () => {
    void handleSyncClick();
  });

  ui.exportButton.addEventListener("click", async () => {
    ui.exportButton.disabled = true;
    try {
      const result = await requestRuntime(
        { type: "TUBESHELF_EXPORT_BACKUP" },
        "errExportBackup",
        transport,
      );
      if (!result.ok) {
        actions.showStatus(result.error, "error");
        return;
      }
      downloadFile(result.data.json, "application/json", result.data.filename);
      await actions.refreshLogUsage();
      actions.showStatus(t("popupBackupExported", result.data.filename));
    } finally {
      ui.exportButton.disabled = false;
    }
  });

  ui.importTriggerButton.addEventListener("click", () => {
    ui.importFileInput.click();
  });

  ui.importFileInput.addEventListener("change", async () => {
    const file = ui.importFileInput.files?.[0];
    if (!file) {
      return;
    }

    const mode: BackupImportMode =
      ui.importModeSelect.value === "overwrite" ? "overwrite" : "merge";
    const previousChannelIds = new Set(
      uiState.state?.channels.map((ch) => ch.id) ?? [],
    );

    try {
      const rawJson = await file.text();
      const result = await requestRuntime(
        {
          type: "TUBESHELF_IMPORT_BACKUP",
          rawJson,
          mode,
        },
        "errImportBackup",
        transport,
      );

      if (!result.ok) {
        await actions.refreshLogUsage();
        actions.showStatus(result.error, "error");
        return;
      }

      const nextState = result.data.state;
      let addedCount = 0;
      let existingCount = 0;
      for (const ch of nextState.channels) {
        if (previousChannelIds.has(ch.id)) {
          existingCount += 1;
        } else {
          addedCount += 1;
        }
      }

      actions.setStateDirect(nextState);
      await actions.refreshLogUsage();
      void actions.refreshTodayRss(false);
      const modeLabel =
        mode === "overwrite"
          ? t("popupImportModeOverwrite")
          : t("popupImportModeMerge");
      actions.showStatus(
        t("popupBackupImported", [
          modeLabel,
          nextState.channels.length,
          addedCount,
          existingCount,
        ]),
      );
    } catch (error) {
      await logger.warn("Failed to read backup file in popup", {
        error: error instanceof Error ? error.message : String(error),
      });
      actions.showStatus(t("errReadBackupFile"), "error");
    } finally {
      ui.importFileInput.value = "";
    }
  });

  ui.logLevelSelect.addEventListener("change", async () => {
    const selected: string = ui.logLevelSelect.value;
    if (!isLogLevel(selected)) {
      return;
    }
    const level: LogLevel = selected;
    const result = await requestRuntime(
      {
        type: "TUBESHELF_SET_LOG_LEVEL",
        logLevel: level,
      },
      "errBackgroundGeneric",
      transport,
    );
    if (!result.ok) {
      actions.showStatus(result.error, "error");
      return;
    }
    if (uiState.state) {
      uiState.state = {
        ...uiState.state,
        preferences: {
          ...uiState.state.preferences,
          logLevel: level,
        },
      };
    }
    await actions.refreshLogUsage();
    actions.showStatus(t("popupLogLevelChanged", level));
  });

  ui.downloadLogsButton.addEventListener("click", async () => {
    ui.downloadLogsButton.disabled = true;
    try {
      const result = await requestRuntime(
        { type: "TUBESHELF_GET_LOGS" },
        "errFetchLogs",
        transport,
      );
      if (!result.ok) {
        actions.showStatus(result.error, "error");
        return;
      }
      const filename = formatLogFilename(now());
      downloadFile(result.data.text, "text/plain;charset=utf-8", filename);
      actions.showStatus(t("popupLogDownloaded", filename));
    } finally {
      ui.downloadLogsButton.disabled = false;
    }
  });

  ui.clearLogsButton.addEventListener("click", async () => {
    ui.clearLogsButton.disabled = true;
    try {
      const result = await requestRuntime(
        { type: "TUBESHELF_CLEAR_LOGS" },
        "errBackgroundGeneric",
        transport,
      );
      if (!result.ok) {
        actions.showStatus(result.error, "error");
        return;
      }
      await actions.refreshLogUsage();
      actions.showStatus(t("popupLogCleared"));
    } finally {
      ui.clearLogsButton.disabled = false;
    }
  });

  return {
    setSettingsOpen,
    dispose: () => {
      doc.removeEventListener("keydown", handleKeydown);
    },
  };
}
