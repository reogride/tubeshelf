import {
  parseRssTodayCache,
  parseState,
  type RssTodayCache,
  type TubeShelfState,
} from "../domain";
import { addLocalStorageChangeListener } from "./runtime/webext";

export const STATE_STORAGE_KEY = "tubeshelfState";
export const LOG_STORAGE_KEY = "tubeshelfLogs";
export const RSS_CACHE_STORAGE_KEY = "tubeshelfRssCache";
export const PENDING_SYNC_TABS_SESSION_KEY = "tubeshelfPendingSyncTabs";

export function subscribeStateChanges(
  listener: (state: TubeShelfState) => void,
): () => void {
  return addLocalStorageChangeListener((changes, areaName) => {
    if (areaName !== "local") {
      return;
    }
    const entry = changes[STATE_STORAGE_KEY];
    if (!entry || entry.newValue === undefined) {
      return;
    }
    const parsed = parseState(entry.newValue);
    if (parsed.ok) {
      listener(parsed.value);
    }
  });
}

export function subscribeRssCacheChanges(
  listener: (cache: RssTodayCache) => void,
): () => void {
  return addLocalStorageChangeListener((changes, areaName) => {
    if (areaName !== "local") {
      return;
    }
    const entry = changes[RSS_CACHE_STORAGE_KEY];
    if (!entry || entry.newValue === undefined) {
      return;
    }
    listener(parseRssTodayCache(entry.newValue));
  });
}
