import { parseState, type TubeShelfState } from "../domain";
import type { I18nKey } from "./i18n";
import {
  type RuntimeMessage,
  type RuntimeMessageOf,
  type RuntimeRequestResult,
  type RuntimeResponse,
  type RuntimeTransport,
  requestRuntime,
  sendRuntimeMessage,
} from "./messaging";
import {
  addLocalStorageChangeListener,
  type StorageChangedHandler,
  type StorageChangeRecord,
} from "./runtime/webext";
import { STATE_STORAGE_KEY } from "./storage";

export type StateChangeSource = "initial" | "storage" | "mutation";

export type StateListener = (
  state: TubeShelfState,
  meta?: { source: StateChangeSource },
) => void;

export type StateReturningMessage = Extract<
  RuntimeMessage,
  {
    type:
      | "TUBESHELF_TOGGLE_FAVORITE"
      | "TUBESHELF_SET_CHANNEL_CATEGORIES"
      | "TUBESHELF_CREATE_CATEGORY"
      | "TUBESHELF_UPDATE_CATEGORY"
      | "TUBESHELF_REORDER_CATEGORY"
      | "TUBESHELF_DELETE_CATEGORY"
      | "TUBESHELF_BULK_ASSIGN_CATEGORY"
      | "TUBESHELF_BULK_SET_FAVORITE"
      | "TUBESHELF_UPSERT_CHANNEL"
      | "TUBESHELF_IMPORT_BACKUP";
  }
>;

export interface TubeShelfStateStoreOptions {
  transport?: RuntimeTransport;
  fetchState?: () => Promise<TubeShelfState | null>;
  addStorageListener?: (listener: StorageChangedHandler) => void;
  removeStorageListener?: (listener: StorageChangedHandler) => void;
}

export interface TubeShelfStateStore {
  start(): Promise<void>;
  getState(): TubeShelfState | null;
  setState(nextState: TubeShelfState): void;
  commitStateMessage<T extends StateReturningMessage["type"]>(
    message: RuntimeMessageOf<T>,
    fallbackErrorKey: I18nKey,
  ): Promise<RuntimeRequestResult<T>>;
  subscribe(listener: StateListener): () => void;
  dispose(): void;
}

function hasStatePayload(
  response: RuntimeResponse,
): response is Extract<RuntimeResponse, { ok: true; state: TubeShelfState }> {
  return response.ok && "state" in response;
}

export type ContentStateStoreOptions = TubeShelfStateStoreOptions;
export type ContentStateStore = TubeShelfStateStore;
export type { StorageChangedHandler, StorageChangeRecord };

/**
 * Shared reactive state store with storage sync and typed state-mutation commits across extension views.
 */
export function createTubeShelfStateStore(
  options?: TubeShelfStateStoreOptions,
): TubeShelfStateStore {
  let currentState: TubeShelfState | null = null;
  let started = false;
  const listeners = new Set<StateListener>();

  const transport = options?.transport ?? sendRuntimeMessage;
  const fetchState =
    options?.fetchState ??
    (async (): Promise<TubeShelfState | null> => {
      const result = await requestRuntime(
        { type: "TUBESHELF_GET_STATE" },
        "errLoadState",
        transport,
      );
      return result.ok ? result.data.state : null;
    });
  const customAddStorageListener = options?.addStorageListener;
  const customRemoveStorageListener = options?.removeStorageListener;
  let unsubscribeDefaultStorage: (() => void) | null = null;

  function notifyListeners(
    state: TubeShelfState,
    source: StateChangeSource,
  ): void {
    for (const listener of listeners) {
      listener(state, { source });
    }
  }

  function applyUpdate(
    nextState: TubeShelfState,
    source: StateChangeSource,
  ): void {
    currentState = nextState;
    notifyListeners(nextState, source);
  }

  function setState(nextState: TubeShelfState): void {
    applyUpdate(nextState, "mutation");
  }

  async function commitStateMessage<T extends StateReturningMessage["type"]>(
    message: RuntimeMessageOf<T>,
    fallbackErrorKey: I18nKey,
  ): Promise<RuntimeRequestResult<T>> {
    const result = await requestRuntime(message, fallbackErrorKey, transport);
    if (result.ok) {
      const payload: RuntimeResponse = result.data;
      if (hasStatePayload(payload)) {
        applyUpdate(payload.state, "mutation");
      }
    }
    return result;
  }

  const handleStorageChange: StorageChangedHandler = (changes, areaName) => {
    if (areaName !== "local") {
      return;
    }
    const entry = changes[STATE_STORAGE_KEY];
    if (!entry || entry.newValue === undefined) {
      return;
    }
    const parsed = parseState(entry.newValue);
    if (parsed.ok) {
      applyUpdate(parsed.value, "storage");
    }
  };

  async function start(): Promise<void> {
    if (!started) {
      started = true;
      if (customAddStorageListener) {
        customAddStorageListener(handleStorageChange);
      } else {
        unsubscribeDefaultStorage =
          addLocalStorageChangeListener(handleStorageChange);
      }
    }
    const initial = await fetchState();
    if (initial) {
      applyUpdate(initial, "initial");
    }
  }

  function subscribe(listener: StateListener): () => void {
    listeners.add(listener);
    if (currentState) {
      listener(currentState, { source: "initial" });
    }
    return () => {
      listeners.delete(listener);
    };
  }

  function dispose(): void {
    if (started) {
      if (customRemoveStorageListener) {
        customRemoveStorageListener(handleStorageChange);
      }
      unsubscribeDefaultStorage?.();
      unsubscribeDefaultStorage = null;
      started = false;
    }
    listeners.clear();
  }

  return {
    start,
    getState: () => currentState,
    setState,
    commitStateMessage,
    subscribe,
    dispose,
  };
}

export const createContentStateStore = createTubeShelfStateStore;
