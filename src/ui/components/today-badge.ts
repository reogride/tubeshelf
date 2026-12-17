import { t } from "../../shared";

export interface TodayBadgeOptions {
  count: number;
}

/**
 * Creates a high-contrast `오늘 +N` badge element for channels and categories.
 */
export function createTodayBadge(options: TodayBadgeOptions): HTMLSpanElement {
  const safeCount = Math.max(0, Math.floor(options.count));
  const badge = document.createElement("span");
  badge.className = "ts-today-badge";
  badge.dataset.todayCount = String(safeCount);
  badge.textContent = t("todayBadgeLabel", safeCount);
  badge.title = t("todayBadgeTitle", safeCount);
  badge.setAttribute("aria-label", t("todayBadgeAria", safeCount));
  return badge;
}
