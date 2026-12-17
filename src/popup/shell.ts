import { LOG_LEVELS } from "../domain";
import { t } from "../shared";
import {
  createCloseIcon,
  createDownloadIcon,
  createExternalLinkIcon,
  createRefreshIcon,
  createSearchInput,
  createSettingsIcon,
  createTrashIcon,
  createUploadIcon,
} from "../ui";
import type { PopupElements, PopupTab } from "./state";

/**
 * Builds the fixed popup header, collapsible settings drawer, tab controls, body, and footer.
 */
export function buildPopupShell(
  doc: Document,
  root: HTMLElement,
  onSearchInput: (value: string) => void,
  onSelectTab: (tab: PopupTab) => void,
): PopupElements {
  // 1. Header
  const header = doc.createElement("header");
  header.className = "ts-header";

  const brand = doc.createElement("div");
  brand.className = "ts-brand";

  const icon = doc.createElement("img");
  icon.className = "ts-brand-icon";
  icon.src = "../icons/tubeshelf.svg";
  icon.width = 22;
  icon.height = 22;
  icon.alt = "";

  const title = doc.createElement("h1");
  title.className = "ts-brand-title";
  title.textContent = t("brandName");

  brand.append(icon, title);

  const headerActions = doc.createElement("div");
  headerActions.className = "ts-header-actions";

  const openManagerButton = doc.createElement("button");
  openManagerButton.type = "button";
  openManagerButton.className = "ts-header-btn";
  openManagerButton.title = t("popupOpenManager");
  openManagerButton.setAttribute("aria-label", t("popupOpenManager"));
  openManagerButton.appendChild(createExternalLinkIcon(15));

  const headerSyncButton = doc.createElement("button");
  headerSyncButton.type = "button";
  headerSyncButton.className = "ts-header-btn";
  headerSyncButton.title = t("popupSyncAction");
  headerSyncButton.setAttribute("aria-label", t("popupSyncAction"));
  headerSyncButton.appendChild(createRefreshIcon(15));

  const settingsToggleButton = doc.createElement("button");
  settingsToggleButton.type = "button";
  settingsToggleButton.className = "ts-header-btn";
  settingsToggleButton.title = t("popupSettingsTitle");
  settingsToggleButton.setAttribute("aria-label", t("popupSettingsTitle"));
  settingsToggleButton.setAttribute("aria-expanded", "false");
  settingsToggleButton.appendChild(createSettingsIcon(15));

  headerActions.append(
    openManagerButton,
    headerSyncButton,
    settingsToggleButton,
  );
  header.append(brand, headerActions);

  // 2. Status Banner
  const statusBanner = doc.createElement("div");
  statusBanner.className = "ts-status";
  statusBanner.setAttribute("role", "status");
  statusBanner.setAttribute("aria-live", "polite");
  statusBanner.hidden = true;

  // 3. Collapsible Settings & Backup Drawer
  const settingsDrawer = doc.createElement("section");
  settingsDrawer.className = "ts-drawer";
  settingsDrawer.setAttribute("aria-label", t("popupSettingsAria"));
  settingsDrawer.hidden = true;

  const drawerHeader = doc.createElement("div");
  drawerHeader.className = "ts-drawer-header";

  const drawerTitle = doc.createElement("span");
  drawerTitle.className = "ts-drawer-title";
  drawerTitle.textContent = t("popupSettingsTitle");

  const settingsCloseButton = doc.createElement("button");
  settingsCloseButton.type = "button";
  settingsCloseButton.className = "ts-icon-btn";
  settingsCloseButton.title = t("popupSettingsClose");
  settingsCloseButton.setAttribute("aria-label", t("popupSettingsClose"));
  settingsCloseButton.appendChild(createCloseIcon(14));

  drawerHeader.append(drawerTitle, settingsCloseButton);

  // Drawer Card 1: Sync status
  const syncCard = doc.createElement("div");
  syncCard.className = "ts-card";

  const syncHeader = doc.createElement("div");
  syncHeader.className = "ts-card-header";
  const syncTitle = doc.createElement("h2");
  syncTitle.className = "ts-card-title";
  syncTitle.textContent = t("popupSyncAction");
  syncHeader.appendChild(syncTitle);

  const lastSyncedText = doc.createElement("p");
  lastSyncedText.className = "ts-meta";
  lastSyncedText.textContent = t("popupLastSyncedLoading");

  const drawerSyncButton = doc.createElement("button");
  drawerSyncButton.type = "button";
  drawerSyncButton.className = "ts-btn ts-btn-primary";
  drawerSyncButton.append(
    createRefreshIcon(14),
    doc.createTextNode(t("popupSyncRunButton")),
  );
  syncCard.append(syncHeader, lastSyncedText, drawerSyncButton);

  // Drawer Card 2: JSON Backup & Restore
  const backupCard = doc.createElement("div");
  backupCard.className = "ts-card";

  const backupTitle = doc.createElement("h2");
  backupTitle.className = "ts-card-title";
  backupTitle.textContent = t("popupBackupTitle");

  const modeRow = doc.createElement("div");
  modeRow.className = "ts-row";

  const modeLabel = doc.createElement("label");
  modeLabel.className = "ts-field-label";
  modeLabel.htmlFor = "ts-import-mode";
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
  backupActions.className = "ts-row-wrap";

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

  const importTriggerButton = doc.createElement("button");
  importTriggerButton.type = "button";
  importTriggerButton.className = "ts-btn";
  importTriggerButton.append(
    createUploadIcon(14),
    doc.createTextNode(t("popupImportJson")),
  );

  backupActions.append(exportButton, importTriggerButton, importFileInput);
  backupCard.append(backupTitle, modeRow, backupActions);

  // Drawer Card 3: Debug Logs
  const logCard = doc.createElement("div");
  logCard.className = "ts-card";

  const logTitle = doc.createElement("h2");
  logTitle.className = "ts-card-title";
  logTitle.textContent = t("popupLogsTitle");

  const levelRow = doc.createElement("div");
  levelRow.className = "ts-row";

  const levelLabel = doc.createElement("label");
  levelLabel.className = "ts-field-label";
  levelLabel.htmlFor = "ts-log-level";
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
  logUsageText.className = "ts-meta";
  logUsageText.textContent = t("popupLogUsage", ["0", "0", "1,024"]);

  const logActions = doc.createElement("div");
  logActions.className = "ts-row-wrap";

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

  settingsDrawer.append(drawerHeader, syncCard, backupCard, logCard);

  // 4. Top Controls (Search + Segmented Tabs)
  const controls = doc.createElement("div");
  controls.className = "ts-controls";

  const searchInput = createSearchInput({
    placeholder: t("commonChannelSearchPlaceholder"),
    onInput: onSearchInput,
  });

  const tabs = doc.createElement("div");
  tabs.className = "ts-tabs";
  tabs.setAttribute("role", "tablist");

  function createTabButton(tab: PopupTab, label: string): HTMLButtonElement {
    const btn = doc.createElement("button");
    btn.type = "button";
    btn.className = "ts-tab-btn";
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", tab === "fav" ? "true" : "false");
    btn.textContent = label;
    btn.addEventListener("click", () => onSelectTab(tab));
    return btn;
  }

  const tabFavButton = createTabButton("fav", t("popupTabFav"));
  const tabCatButton = createTabButton("cat", t("popupTabCat"));
  const tabLinkButton = createTabButton("link", t("popupTabLink"));

  tabs.append(tabFavButton, tabCatButton, tabLinkButton);
  controls.append(searchInput.element, tabs);

  // 5. Scrollable Body
  const body = doc.createElement("main");
  body.className = "ts-body";

  // 6. Bottom Status Bar
  const footer = doc.createElement("footer");
  footer.className = "ts-footer";

  const footerStats = doc.createElement("span");
  footerStats.className = "ts-footer-stats";
  footerStats.textContent = t("popupFooterStats", [0, 0]);

  const footerSyncButton = doc.createElement("button");
  footerSyncButton.type = "button";
  footerSyncButton.className = "ts-btn";
  footerSyncButton.append(
    createRefreshIcon(13),
    doc.createTextNode(t("popupSyncButton")),
  );

  footer.append(footerStats, footerSyncButton);

  root.replaceChildren(
    header,
    statusBanner,
    settingsDrawer,
    controls,
    body,
    footer,
  );

  return {
    openManagerButton,
    headerSyncButton,
    settingsToggleButton,
    settingsCloseButton,
    statusBanner,
    settingsDrawer,
    lastSyncedText,
    drawerSyncButton,
    exportButton,
    importModeSelect,
    importFileInput,
    importTriggerButton,
    logLevelSelect,
    logUsageText,
    downloadLogsButton,
    clearLogsButton,
    controls,
    searchInput,
    tabFavButton,
    tabCatButton,
    tabLinkButton,
    body,
    footerStats,
    footerSyncButton,
  };
}
