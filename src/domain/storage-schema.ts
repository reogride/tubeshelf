import {
  createInvalidSchemaError,
  createMalformedJsonError,
  createUnsupportedSchemaVersionError,
  type DomainError,
} from "./errors";
import { isLogLevel, type LogLevel } from "./log-buffer";

export const SCHEMA_VERSION = 1;

export type { LogLevel };

export interface ChannelRecord {
  id: string;
  name: string;
  handle: string;
  url: string;
  avatarUrl: string;
  favorite: boolean;
  categoryIds: string[];
  addedAt: string;
  updatedAt: string;
}

export interface CategoryRecord {
  id: string;
  name: string;
  color: string;
  order: number;
  trackRssToday: boolean;
}

export interface Preferences {
  logLevel: LogLevel;
  excludeShortsByDefault: boolean;
  lastSyncedAt: string | null;
}

export interface TubeShelfState {
  schemaVersion: number;
  channels: ChannelRecord[];
  categories: CategoryRecord[];
  preferences: Preferences;
}

export interface ScannedChannel {
  id: string;
  name: string;
  handle: string;
  url: string;
  avatarUrl: string;
}

export type ParseResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: DomainError };

export interface ReconcileResult {
  nextState: TubeShelfState;
  added: number;
  removed: number;
  updated: number;
  total: number;
  skippedReason?: "empty_scan";
}

const CHANNEL_ID_PATTERN = /^UC[A-Za-z0-9_-]+$/;

export function isValidChannelId(value: string): boolean {
  return CHANNEL_ID_PATTERN.test(value);
}

export function createDefaultState(): TubeShelfState {
  return {
    schemaVersion: SCHEMA_VERSION,
    channels: [],
    categories: [],
    preferences: {
      logLevel: "INFO",
      excludeShortsByDefault: true,
      lastSyncedAt: null,
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseStringArray(
  value: unknown,
  fieldName: string,
): ParseResult<string[]> {
  if (!Array.isArray(value)) {
    return {
      ok: false,
      error: createInvalidSchemaError(`${fieldName} must be an array`),
    };
  }
  const seen = new Set<string>();
  const items: string[] = [];
  for (let i = 0; i < value.length; i += 1) {
    const entry = value[i];
    if (typeof entry !== "string" || entry.trim().length === 0) {
      return {
        ok: false,
        error: createInvalidSchemaError(
          `${fieldName}[${i}] must be a non-empty string`,
        ),
      };
    }
    if (!seen.has(entry)) {
      seen.add(entry);
      items.push(entry);
    }
  }
  return { ok: true, value: items };
}

function parseChannelRecord(
  input: unknown,
  index: number,
): ParseResult<ChannelRecord> {
  if (!isRecord(input)) {
    return {
      ok: false,
      error: createInvalidSchemaError(`channels[${index}] must be an object`),
    };
  }

  const {
    id,
    name,
    handle,
    url,
    avatarUrl,
    favorite,
    categoryIds,
    addedAt,
    updatedAt,
  } = input;

  if (typeof id !== "string" || !isValidChannelId(id)) {
    return {
      ok: false,
      error: createInvalidSchemaError(
        `channels[${index}].id must be a valid UC... channel ID`,
      ),
    };
  }
  if (typeof name !== "string" || name.trim().length === 0) {
    return {
      ok: false,
      error: createInvalidSchemaError(
        `channels[${index}].name must be a non-empty string`,
      ),
    };
  }
  if (typeof handle !== "string") {
    return {
      ok: false,
      error: createInvalidSchemaError(
        `channels[${index}].handle must be a string`,
      ),
    };
  }
  if (typeof url !== "string" || url.trim().length === 0) {
    return {
      ok: false,
      error: createInvalidSchemaError(
        `channels[${index}].url must be a non-empty string`,
      ),
    };
  }
  if (typeof avatarUrl !== "string") {
    return {
      ok: false,
      error: createInvalidSchemaError(
        `channels[${index}].avatarUrl must be a string`,
      ),
    };
  }
  if (typeof favorite !== "boolean") {
    return {
      ok: false,
      error: createInvalidSchemaError(
        `channels[${index}].favorite must be a boolean`,
      ),
    };
  }

  const parsedCategoryIds = parseStringArray(
    categoryIds,
    `channels[${index}].categoryIds`,
  );
  if (!parsedCategoryIds.ok) {
    return parsedCategoryIds;
  }

  if (typeof addedAt !== "string" || addedAt.trim().length === 0) {
    return {
      ok: false,
      error: createInvalidSchemaError(
        `channels[${index}].addedAt must be a non-empty string`,
      ),
    };
  }
  if (typeof updatedAt !== "string" || updatedAt.trim().length === 0) {
    return {
      ok: false,
      error: createInvalidSchemaError(
        `channels[${index}].updatedAt must be a non-empty string`,
      ),
    };
  }

  return {
    ok: true,
    value: {
      id,
      name: name.trim(),
      handle,
      url,
      avatarUrl,
      favorite,
      categoryIds: parsedCategoryIds.value,
      addedAt,
      updatedAt,
    },
  };
}

function parseCategoryRecord(
  input: unknown,
  index: number,
): ParseResult<CategoryRecord> {
  if (!isRecord(input)) {
    return {
      ok: false,
      error: createInvalidSchemaError(`categories[${index}] must be an object`),
    };
  }

  const { id, name, color, order, trackRssToday } = input;

  if (typeof id !== "string" || id.trim().length === 0) {
    return {
      ok: false,
      error: createInvalidSchemaError(
        `categories[${index}].id must be a non-empty string`,
      ),
    };
  }
  if (typeof name !== "string" || name.trim().length === 0) {
    return {
      ok: false,
      error: createInvalidSchemaError(
        `categories[${index}].name must be a non-empty string`,
      ),
    };
  }
  if (typeof color !== "string" || color.trim().length === 0) {
    return {
      ok: false,
      error: createInvalidSchemaError(
        `categories[${index}].color must be a non-empty string`,
      ),
    };
  }
  if (typeof order !== "number" || !Number.isFinite(order)) {
    return {
      ok: false,
      error: createInvalidSchemaError(
        `categories[${index}].order must be a finite number`,
      ),
    };
  }
  if (typeof trackRssToday !== "boolean") {
    return {
      ok: false,
      error: createInvalidSchemaError(
        `categories[${index}].trackRssToday must be a boolean`,
      ),
    };
  }

  return {
    ok: true,
    value: {
      id,
      name: name.trim(),
      color,
      order,
      trackRssToday,
    },
  };
}

function parsePreferences(input: unknown): ParseResult<Preferences> {
  if (!isRecord(input)) {
    return {
      ok: false,
      error: createInvalidSchemaError("preferences must be an object"),
    };
  }

  const { logLevel, excludeShortsByDefault, lastSyncedAt } = input;

  if (!isLogLevel(logLevel)) {
    return {
      ok: false,
      error: createInvalidSchemaError("preferences.logLevel is invalid"),
    };
  }
  if (typeof excludeShortsByDefault !== "boolean") {
    return {
      ok: false,
      error: createInvalidSchemaError(
        "preferences.excludeShortsByDefault must be a boolean",
      ),
    };
  }
  if (lastSyncedAt !== null && typeof lastSyncedAt !== "string") {
    return {
      ok: false,
      error: createInvalidSchemaError(
        "preferences.lastSyncedAt must be a string or null",
      ),
    };
  }

  return {
    ok: true,
    value: {
      logLevel,
      excludeShortsByDefault,
      lastSyncedAt,
    },
  };
}

export function parseState(input: unknown): ParseResult<TubeShelfState> {
  if (!isRecord(input)) {
    return {
      ok: false,
      error: createInvalidSchemaError("State must be an object"),
    };
  }

  if (input.schemaVersion !== SCHEMA_VERSION) {
    return {
      ok: false,
      error: createUnsupportedSchemaVersionError(SCHEMA_VERSION),
    };
  }

  if (!Array.isArray(input.channels)) {
    return {
      ok: false,
      error: createInvalidSchemaError("channels must be an array"),
    };
  }

  const channels: ChannelRecord[] = [];
  const seenChannelIds = new Set<string>();
  for (let i = 0; i < input.channels.length; i += 1) {
    const parsedChannel = parseChannelRecord(input.channels[i], i);
    if (!parsedChannel.ok) {
      return parsedChannel;
    }
    if (!seenChannelIds.has(parsedChannel.value.id)) {
      seenChannelIds.add(parsedChannel.value.id);
      channels.push(parsedChannel.value);
    }
  }

  if (!Array.isArray(input.categories)) {
    return {
      ok: false,
      error: createInvalidSchemaError("categories must be an array"),
    };
  }

  const categories: CategoryRecord[] = [];
  const seenCategoryIds = new Set<string>();
  for (let i = 0; i < input.categories.length; i += 1) {
    const parsedCategory = parseCategoryRecord(input.categories[i], i);
    if (!parsedCategory.ok) {
      return parsedCategory;
    }
    if (!seenCategoryIds.has(parsedCategory.value.id)) {
      seenCategoryIds.add(parsedCategory.value.id);
      categories.push(parsedCategory.value);
    }
  }

  const parsedPreferences = parsePreferences(input.preferences);
  if (!parsedPreferences.ok) {
    return parsedPreferences;
  }

  return {
    ok: true,
    value: {
      schemaVersion: SCHEMA_VERSION,
      channels,
      categories,
      preferences: parsedPreferences.value,
    },
  };
}

function deduplicateScanned(
  scanned: readonly ScannedChannel[],
): ScannedChannel[] {
  const byId = new Map<string, ScannedChannel>();
  for (const item of scanned) {
    if (!isValidChannelId(item.id)) {
      continue;
    }
    const cleanName = item.name.trim();
    const existing = byId.get(item.id);
    if (!existing) {
      byId.set(item.id, {
        id: item.id,
        name: cleanName || item.handle || item.id,
        handle: item.handle.trim(),
        url: item.url.trim() || `https://www.youtube.com/channel/${item.id}`,
        avatarUrl: item.avatarUrl.trim(),
      });
      continue;
    }

    byId.set(item.id, {
      id: item.id,
      name:
        existing.name && existing.name !== existing.id
          ? existing.name
          : cleanName || existing.name,
      handle: existing.handle || item.handle.trim(),
      url: existing.url || item.url.trim(),
      avatarUrl: existing.avatarUrl || item.avatarUrl.trim(),
    });
  }
  return Array.from(byId.values());
}

export function reconcileSubscriptions(
  current: TubeShelfState,
  scanned: readonly ScannedChannel[],
  nowIso: string,
): ReconcileResult {
  const deduped = deduplicateScanned(scanned);
  if (deduped.length === 0) {
    return {
      nextState: current,
      added: 0,
      removed: 0,
      updated: 0,
      total: current.channels.length,
      skippedReason: "empty_scan",
    };
  }

  const existingById = new Map<string, ChannelRecord>();
  for (const ch of current.channels) {
    existingById.set(ch.id, ch);
  }

  const scannedIds = new Set<string>();
  const nextChannels: ChannelRecord[] = [];
  let added = 0;
  let updated = 0;

  for (const item of deduped) {
    scannedIds.add(item.id);
    const prev = existingById.get(item.id);
    if (!prev) {
      added += 1;
      nextChannels.push({
        id: item.id,
        name: item.name,
        handle: item.handle,
        url: item.url,
        avatarUrl: item.avatarUrl,
        favorite: false,
        categoryIds: [],
        addedAt: nowIso,
        updatedAt: nowIso,
      });
      continue;
    }

    const nextName = item.name || prev.name;
    const nextHandle = item.handle || prev.handle;
    const nextUrl = item.url || prev.url;
    const nextAvatarUrl = item.avatarUrl || prev.avatarUrl;
    const metadataChanged =
      nextName !== prev.name ||
      nextHandle !== prev.handle ||
      nextUrl !== prev.url ||
      nextAvatarUrl !== prev.avatarUrl;

    if (metadataChanged) {
      updated += 1;
    }

    nextChannels.push({
      id: prev.id,
      name: nextName,
      handle: nextHandle,
      url: nextUrl,
      avatarUrl: nextAvatarUrl,
      favorite: prev.favorite,
      categoryIds: [...prev.categoryIds],
      addedAt: prev.addedAt,
      updatedAt: metadataChanged ? nowIso : prev.updatedAt,
    });
  }

  let removed = 0;
  for (const prev of current.channels) {
    if (!scannedIds.has(prev.id)) {
      removed += 1;
    }
  }

  const nextState: TubeShelfState = {
    schemaVersion: SCHEMA_VERSION,
    channels: nextChannels,
    categories: current.categories.map((cat) => ({ ...cat })),
    preferences: {
      ...current.preferences,
      lastSyncedAt: nowIso,
    },
  };

  return {
    nextState,
    added,
    removed,
    updated,
    total: nextChannels.length,
  };
}

export function exportBackupJson(state: TubeShelfState): string {
  return JSON.stringify(state, null, 2);
}

function mergeStates(
  current: TubeShelfState,
  incoming: TubeShelfState,
): TubeShelfState {
  const categoryMap = new Map<string, CategoryRecord>();
  for (const cat of current.categories) {
    categoryMap.set(cat.id, { ...cat });
  }
  for (const cat of incoming.categories) {
    if (!categoryMap.has(cat.id)) {
      categoryMap.set(cat.id, { ...cat });
    }
  }

  const channelMap = new Map<string, ChannelRecord>();
  for (const ch of current.channels) {
    channelMap.set(ch.id, {
      ...ch,
      categoryIds: [...ch.categoryIds],
    });
  }

  for (const inc of incoming.channels) {
    const existing = channelMap.get(inc.id);
    if (!existing) {
      channelMap.set(inc.id, {
        ...inc,
        categoryIds: [...inc.categoryIds],
      });
      continue;
    }

    const mergedCategoryIds = Array.from(
      new Set([...existing.categoryIds, ...inc.categoryIds]),
    );
    channelMap.set(inc.id, {
      id: existing.id,
      name: existing.name || inc.name,
      handle: existing.handle || inc.handle,
      url: existing.url || inc.url,
      avatarUrl: existing.avatarUrl || inc.avatarUrl,
      favorite: existing.favorite || inc.favorite,
      categoryIds: mergedCategoryIds,
      addedAt: existing.addedAt,
      updatedAt: existing.updatedAt,
    });
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    channels: Array.from(channelMap.values()),
    categories: Array.from(categoryMap.values()),
    preferences: {
      ...current.preferences,
    },
  };
}

export function importBackupJson(
  current: TubeShelfState,
  rawJson: string,
  mode: "merge" | "overwrite",
): ParseResult<TubeShelfState> {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawJson);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Invalid JSON syntax";
    return { ok: false, error: createMalformedJsonError(message) };
  }

  const validated = parseState(parsedJson);
  if (!validated.ok) {
    return validated;
  }

  if (mode === "overwrite") {
    return { ok: true, value: validated.value };
  }

  return {
    ok: true,
    value: mergeStates(current, validated.value),
  };
}
