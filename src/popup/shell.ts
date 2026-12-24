import { t } from "../shared";
import {
  createExternalLinkIcon,
  createRefreshIcon,
  createSearchInput,
  createSettingsIcon,
} from "../ui";
import type { PopupElements, PopupTab } from "./state";

/**
 * Builds the fixed popup header, status banner, tab controls, body, and footer.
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

  // 3. Top Controls (Search + Segmented Tabs)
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

  root.replaceChildren(header, statusBanner, controls, body, footer);

  return {
    openManagerButton,
    headerSyncButton,
    settingsToggleButton,
    statusBanner,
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
