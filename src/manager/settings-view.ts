import {
  formatKstTimestamp,
  isLogLevel,
  LOG_LEVELS,
  type LogLevel,
  type TubeShelfState,
} from "../domain";
import {
  type BackupImportMode,
  type Logger,
  type RuntimeTransport,
  requestRuntime,
  type TubeShelfStateStore,
  t,
} from "../shared";
import {
  createDownloadIcon,
  createRefreshIcon,
  createTrashIcon,
  createUploadIcon,
  type ToastController,
} from "../ui";

export type SettingsSyncRunResult =
  | { ok: true; message: string; tone: "default" | "error" }
  | { ok: false; error: string };

export interface ManagerSettingsViewOptions {
  doc: Document;
  transport: RuntimeTransport;
  stateStore: TubeShelfStateStore;
  toast: ToastController;
  logger: Logger;
  downloadFile: (content: string, mimeType: string, filename: string) => void;
  now: () => Date;
  onRunSync: () => Promise<SettingsSyncRunResult>;
}

export interface ManagerSettingsView {
  element: HTMLElement;
  applyState(state: TubeShelfState): void;
  refreshLogUsage(): Promise<void>;
  setSyncDisabled(disabled: boolean): void;
  clearStatus(): void;
}

export function formatLastSynced(iso: string | null): string {
  if (!iso) {
    return t("popupLastSyncedNone");
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return t("popupLastSyncedValue", iso);
  }
  return t("popupLastSyncedValue", formatKstTimestamp(date));
}

export function formatKb(bytes: number): string {
  return Math.round(bytes / 1024).toLocaleString("en-US");
}

export function formatLogFilename(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `tubeshelf-logs-${year}-${month}-${day}.log`;
}

export function triggerFileDownload(
  doc: Document,
  win: Window,
  content: string,
  mimeType: string,
  filename: string,
): void {
  const blob = new Blob([content], { type: mimeType });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = doc.createElement("a");
  anchor.href = objectUrl;
  anchor.download = filename;
  doc.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  win.setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 1000);
}

/**
 * Builds the 3-card Backup & Debug Settings view rendered inside the persistent Manager tab.
 */
export function createManagerSettingsView(
  options: ManagerSettingsViewOptions,
): ManagerSettingsView {
  const {
    doc,
    transport,
    stateStore,
    toast,
    logger,
    downloadFile,
    now,
    onRunSync,
  } = options;

  const container = doc.createElement("div");
  container.className = "ts-mgr-settings";

  const statusBanner = doc.createElement("div");
  statusBanner.className = "ts-mgr-status";
  statusBanner.setAttribute("role", "status");
  statusBanner.setAttribute("aria-live", "polite");
  statusBanner.hidden = true;

  function showStatus(message: string, tone: "info" | "error" = "info"): void {
    statusBanner.textContent = message;
    statusBanner.dataset.tone = tone;
    statusBanner.hidden = false;
  }

  function clearStatus(): void {
    statusBanner.hidden = true;
    statusBanner.textContent = "";
    delete statusBanner.dataset.tone;
  }

  // Card 1: Subscription Sync
  const syncCard = doc.createElement("section");
  syncCard.className = "ts-mgr-settings-card";

  const syncTitle = doc.createElement("h3");
  syncTitle.className = "ts-mgr-settings-card-title";
  syncTitle.textContent = t("popupSyncAction");

  const lastSyncedText = doc.createElement("p");
  lastSyncedText.className = "ts-mgr-settings-meta";
  lastSyncedText.textContent = t("popupLastSyncedLoading");

  const syncRunButton = doc.createElement("button");
  syncRunButton.type = "button";
  syncRunButton.className = "ts-btn ts-btn-primary ts-btn-full";
  syncRunButton.append(
    createRefreshIcon(14),
    doc.createTextNode(t("popupSyncRunButton")),
  );

  syncCard.append(syncTitle, lastSyncedText, syncRunButton);

  // Card 2: JSON Backup & Restore
  const backupCard = doc.createElement("section");
  backupCard.className = "ts-mgr-settings-card";

  const backupTitle = doc.createElement("h3");
  backupTitle.className = "ts-mgr-settings-card-title";
  backupTitle.textContent = t("popupBackupTitle");

  const modeRow = doc.createElement("div");
  modeRow.className = "ts-mgr-settings-row";

  const modeLabel = doc.createElement("label");
  modeLabel.className = "ts-mgr-settings-label";
  modeLabel.setAttribute("for", "ts-import-mode");
  modeLabel.textContent = t("popupImportModeLabel");

  const importModeSelect = doc.createElement("select");
  importModeSelect.id = "ts-import-mode";
  importModeSelect.className = "ts-select";

  const mergeOpt = doc.createElement("option");
  mergeOpt.value = "merge";
  mergeOpt.textContent = t("popupImportModeMerge");
  mergeOpt.selected = true;

  const overwriteOpt = doc.createElement("option");
  overwriteOpt.value = "overwrite";
  overwriteOpt.textContent = t("popupImportModeOverwrite");

  importModeSelect.append(mergeOpt, overwriteOpt);
  modeRow.append(modeLabel, importModeSelect);

  const backupActions = doc.createElement("div");
  backupActions.className = "ts-mgr-settings-actions";

  const exportButton = doc.createElement("button");
  exportButton.type = "button";
  exportButton.className = "ts-btn";
  exportButton.append(
    createDownloadIcon(14),
    doc.createTextNode(t("popupExportJson")),
  );

  const importFileInput = doc.createElement("input");
  importFileInput.type = "file";
  importFileInput.accept = ".json,application/json";
  importFileInput.className = "ts-file-input";
  importFileInput.id = "ts-import-file";
  importFileInput.tabIndex = -1;
  importFileInput.setAttribute("aria-hidden", "true");

  const importTriggerButton = doc.createElement("button");
  importTriggerButton.type = "button";
  importTriggerButton.className = "ts-btn";
  importTriggerButton.append(
    createUploadIcon(14),
    doc.createTextNode(t("popupImportJson")),
  );

  backupActions.append(exportButton, importTriggerButton, importFileInput);
  backupCard.append(backupTitle, modeRow, backupActions);

  // Card 3: Debug Logs
  const logCard = doc.createElement("section");
  logCard.className = "ts-mgr-settings-card";

  const logTitle = doc.createElement("h3");
  logTitle.className = "ts-mgr-settings-card-title";
  logTitle.textContent = t("popupLogsTitle");

  const levelRow = doc.createElement("div");
  levelRow.className = "ts-mgr-settings-row";

  const levelLabel = doc.createElement("label");
  levelLabel.className = "ts-mgr-settings-label";
  levelLabel.setAttribute("for", "ts-log-level");
  levelLabel.textContent = t("popupLogLevelLabel");

  const logLevelSelect = doc.createElement("select");
  logLevelSelect.id = "ts-log-level";
  logLevelSelect.className = "ts-select";

  for (const level of LOG_LEVELS) {
    const opt = doc.createElement("option");
    opt.value = level;
    opt.textContent = level === "INFO" ? t("popupLogLevelInfoDefault") : level;
    logLevelSelect.appendChild(opt);
  }

  levelRow.append(levelLabel, logLevelSelect);

  const logUsageText = doc.createElement("p");
  logUsageText.className = "ts-mgr-settings-meta";
  logUsageText.textContent = t("popupLogUsage", ["0", "0", "1,024"]);

  const logActions = doc.createElement("div");
  logActions.className = "ts-mgr-settings-actions";

  const downloadLogsButton = doc.createElement("button");
  downloadLogsButton.type = "button";
  downloadLogsButton.className = "ts-btn";
  downloadLogsButton.append(
    createDownloadIcon(14),
    doc.createTextNode(t("popupDownloadLogs")),
  );

  const clearLogsButton = doc.createElement("button");
  clearLogsButton.type = "button";
  clearLogsButton.className = "ts-btn ts-btn-danger";
  clearLogsButton.append(
    createTrashIcon(14),
    doc.createTextNode(t("popupClearLogs")),
  );

  logActions.append(downloadLogsButton, clearLogsButton);
  logCard.append(logTitle, levelRow, logUsageText, logActions);

  container.append(statusBanner, syncCard, backupCard, logCard);

  async function refreshLogUsage(): Promise<void> {
    const result = await requestRuntime(
      { type: "TUBESHELF_GET_LOGS" },
      "errFetchLogs",
      transport,
    );
    if (result.ok) {
      const maxKb = formatKb(result.data.maxBytesPerSlot);
      logUsageText.textContent = t("popupLogUsage", [
        formatKb(result.data.activeBytes),
        formatKb(result.data.archiveBytes),
        maxKb,
      ]);
    }
  }

  function applyState(state: TubeShelfState): void {
    lastSyncedText.textContent = formatLastSynced(
      state.preferences.lastSyncedAt,
    );
    logLevelSelect.value = state.preferences.logLevel;
  }

  function setSyncDisabled(disabled: boolean): void {
    syncRunButton.disabled = disabled;
  }

  syncRunButton.addEventListener("click", async () => {
    const result = await onRunSync();
    if (!result.ok) {
      showStatus(result.error, "error");
      return;
    }
    showStatus(result.message, result.tone === "error" ? "error" : "info");
  });

  exportButton.addEventListener("click", async () => {
    exportButton.disabled = true;
    try {
      const result = await requestRuntime(
        { type: "TUBESHELF_EXPORT_BACKUP" },
        "errExportBackup",
        transport,
      );
      if (!result.ok) {
        showStatus(result.error, "error");
        toast.show(result.error);
        return;
      }
      downloadFile(result.data.json, "application/json", result.data.filename);
      await refreshLogUsage();
      const message = t("popupBackupExported", result.data.filename);
      showStatus(message, "info");
      toast.show(message);
    } finally {
      exportButton.disabled = false;
    }
  });

  importTriggerButton.addEventListener("click", () => {
    importFileInput.click();
  });

  importFileInput.addEventListener("change", async () => {
    const file = importFileInput.files?.[0];
    if (!file) {
      return;
    }

    const mode: BackupImportMode =
      importModeSelect.value === "overwrite" ? "overwrite" : "merge";
    const previousChannelIds = new Set(
      stateStore.getState()?.channels.map((ch) => ch.id) ?? [],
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
        await refreshLogUsage();
        showStatus(result.error, "error");
        toast.show(result.error);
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

      stateStore.setState(nextState);
      await refreshLogUsage();
      const modeLabel =
        mode === "overwrite"
          ? t("popupImportModeOverwrite")
          : t("popupImportModeMerge");
      const message = t("popupBackupImported", [
        modeLabel,
        nextState.channels.length,
        addedCount,
        existingCount,
      ]);
      showStatus(message, "info");
      toast.show(message);
    } catch (error) {
      await logger.warn("Failed to read backup file in manager", {
        error: error instanceof Error ? error.message : String(error),
      });
      const message = t("errReadBackupFile");
      showStatus(message, "error");
      toast.show(message);
    } finally {
      importFileInput.value = "";
    }
  });

  logLevelSelect.addEventListener("change", async () => {
    const selected: string = logLevelSelect.value;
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
      logLevelSelect.value =
        stateStore.getState()?.preferences.logLevel ?? "INFO";
      showStatus(result.error, "error");
      toast.show(result.error);
      return;
    }
    const current = stateStore.getState();
    if (current) {
      stateStore.setState({
        ...current,
        preferences: {
          ...current.preferences,
          logLevel: level,
        },
      });
    }
    await refreshLogUsage();
    const message = t("popupLogLevelChanged", level);
    showStatus(message, "info");
    toast.show(message);
  });

  downloadLogsButton.addEventListener("click", async () => {
    downloadLogsButton.disabled = true;
    try {
      const result = await requestRuntime(
        { type: "TUBESHELF_GET_LOGS" },
        "errFetchLogs",
        transport,
      );
      if (!result.ok) {
        showStatus(result.error, "error");
        toast.show(result.error);
        return;
      }
      const filename = formatLogFilename(now());
      downloadFile(result.data.text, "text/plain;charset=utf-8", filename);
      const message = t("popupLogDownloaded", filename);
      showStatus(message, "info");
      toast.show(message);
    } finally {
      downloadLogsButton.disabled = false;
    }
  });

  clearLogsButton.addEventListener("click", async () => {
    clearLogsButton.disabled = true;
    try {
      const result = await requestRuntime(
        { type: "TUBESHELF_CLEAR_LOGS" },
        "errBackgroundGeneric",
        transport,
      );
      if (!result.ok) {
        showStatus(result.error, "error");
        toast.show(result.error);
        return;
      }
      await refreshLogUsage();
      const message = t("popupLogCleared");
      showStatus(message, "info");
      toast.show(message);
    } finally {
      clearLogsButton.disabled = false;
    }
  });

  return {
    element: container,
    applyState,
    refreshLogUsage,
    setSyncDisabled,
    clearStatus,
  };
}
