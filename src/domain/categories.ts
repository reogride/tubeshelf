import {
  normalizeChannelAvatarUrl,
  normalizeYoutubeChannelUrl,
} from "./channel-scan";
import {
  createCategoryNameEmptyError,
  createCategoryNotFoundError,
  createChannelNotFoundError,
  createInvalidCategoryColorError,
  createInvalidChannelIdError,
  type DomainError,
} from "./errors";
import {
  type CategoryRecord,
  type ChannelRecord,
  isValidChannelId,
  type ParseResult,
  SCHEMA_VERSION,
  type ScannedChannel,
  type TubeShelfState,
} from "./storage-schema";

export const CATEGORY_COLORS = [
  "#3EA6FF",
  "#34D399",
  "#A78BFA",
  "#F59E0B",
  "#F87171",
  "#38BDF8",
  "#FB923C",
  "#9CA3AF",
] as const;

export type CategoryColor = (typeof CATEGORY_COLORS)[number];

export interface CreateCategoryInput {
  name: string;
  color?: string;
}

export interface UpdateCategoryInput {
  categoryId: string;
  name?: string;
  color?: string;
  trackRssToday?: boolean;
}

export interface BulkAssignCategoryInput {
  channelIds: readonly string[];
  categoryId: string;
  mode: "add" | "remove";
}

export interface BulkSetFavoriteInput {
  channelIds: readonly string[];
  favorite: boolean;
}

export type BulkMutationResult =
  | { ok: true; state: TubeShelfState; affectedCount: number }
  | { ok: false; error: DomainError };

const HEX_COLOR_PATTERN = /^#[0-9A-Fa-f]{6}$/;

function isValidHexColor(color: string): boolean {
  return HEX_COLOR_PATTERN.test(color.trim());
}

function generateUniqueCategoryId(
  existingCategories: readonly CategoryRecord[],
): string {
  const existingIds = new Set(existingCategories.map((cat) => cat.id));
  let index = existingCategories.length + 1;
  while (existingIds.has(`cat_${index}`)) {
    index += 1;
  }
  return `cat_${index}`;
}

function normalizeCategoryOrders(
  categories: readonly CategoryRecord[],
): CategoryRecord[] {
  return categories.map((cat, index) => ({
    ...cat,
    order: index,
  }));
}

function sortCategoriesByOrder(
  categories: readonly CategoryRecord[],
): CategoryRecord[] {
  return [...categories]
    .sort((a, b) => a.order - b.order)
    .map((cat) => ({ ...cat }));
}

function cloneChannels(channels: readonly ChannelRecord[]): ChannelRecord[] {
  return channels.map((ch) => ({
    ...ch,
    categoryIds: [...ch.categoryIds],
  }));
}

function withUpdatedState(
  state: TubeShelfState,
  categories: CategoryRecord[],
  channels: ChannelRecord[],
): TubeShelfState {
  return {
    schemaVersion: SCHEMA_VERSION,
    channels,
    categories,
    preferences: { ...state.preferences },
  };
}

/**
 * Returns categories sorted ascending by their `order` field.
 */
export function getSortedCategories(state: TubeShelfState): CategoryRecord[] {
  return sortCategoriesByOrder(state.categories);
}

/**
 * Creates a new category with trimmed name, unique ID, default color, and `trackRssToday: false`.
 */
export function createCategory(
  state: TubeShelfState,
  input: CreateCategoryInput,
): ParseResult<TubeShelfState> {
  const trimmedName = input.name.trim();
  if (trimmedName.length === 0) {
    return { ok: false, error: createCategoryNameEmptyError() };
  }

  let color: string =
    CATEGORY_COLORS[state.categories.length % CATEGORY_COLORS.length] ??
    CATEGORY_COLORS[0];
  if (input.color !== undefined) {
    const trimmedColor = input.color.trim();
    if (!isValidHexColor(trimmedColor)) {
      return { ok: false, error: createInvalidCategoryColorError() };
    }
    color = trimmedColor;
  }

  const sorted = sortCategoriesByOrder(state.categories);
  const newCategory: CategoryRecord = {
    id: generateUniqueCategoryId(sorted),
    name: trimmedName,
    color,
    order: sorted.length,
    trackRssToday: false,
  };

  return {
    ok: true,
    value: withUpdatedState(
      state,
      normalizeCategoryOrders([...sorted, newCategory]),
      cloneChannels(state.channels),
    ),
  };
}

/**
 * Renames an existing category.
 */
export function renameCategory(
  state: TubeShelfState,
  categoryId: string,
  name: string,
): ParseResult<TubeShelfState> {
  const trimmedName = name.trim();
  if (trimmedName.length === 0) {
    return { ok: false, error: createCategoryNameEmptyError() };
  }

  const found = state.categories.some((cat) => cat.id === categoryId);
  if (!found) {
    return { ok: false, error: createCategoryNotFoundError() };
  }

  const nextCategories = state.categories.map((cat) =>
    cat.id === categoryId ? { ...cat, name: trimmedName } : { ...cat },
  );

  return {
    ok: true,
    value: withUpdatedState(
      state,
      nextCategories,
      cloneChannels(state.channels),
    ),
  };
}

/**
 * Changes the color of an existing category.
 */
export function recolorCategory(
  state: TubeShelfState,
  categoryId: string,
  color: string,
): ParseResult<TubeShelfState> {
  const trimmedColor = color.trim();
  if (!isValidHexColor(trimmedColor)) {
    return { ok: false, error: createInvalidCategoryColorError() };
  }

  const found = state.categories.some((cat) => cat.id === categoryId);
  if (!found) {
    return { ok: false, error: createCategoryNotFoundError() };
  }

  const nextCategories = state.categories.map((cat) =>
    cat.id === categoryId ? { ...cat, color: trimmedColor } : { ...cat },
  );

  return {
    ok: true,
    value: withUpdatedState(
      state,
      nextCategories,
      cloneChannels(state.channels),
    ),
  };
}

/**
 * Applies name, color, and/or today-RSS tracking updates to a category atomically.
 */
export function updateCategory(
  state: TubeShelfState,
  input: UpdateCategoryInput,
): ParseResult<TubeShelfState> {
  let nextResult: ParseResult<TubeShelfState> = {
    ok: true,
    value: state,
  };
  if (input.name !== undefined) {
    nextResult = renameCategory(nextResult.value, input.categoryId, input.name);
    if (!nextResult.ok) {
      return nextResult;
    }
  }
  if (input.color !== undefined) {
    nextResult = recolorCategory(
      nextResult.value,
      input.categoryId,
      input.color,
    );
    if (!nextResult.ok) {
      return nextResult;
    }
  }
  if (input.trackRssToday !== undefined) {
    nextResult = toggleCategoryRssTrack(
      nextResult.value,
      input.categoryId,
      input.trackRssToday,
    );
    if (!nextResult.ok) {
      return nextResult;
    }
  }
  return nextResult;
}

/**
 * Moves a category one position up or down and re-normalizes `order`.
 */
export function reorderCategory(
  state: TubeShelfState,
  categoryId: string,
  direction: "up" | "down",
): ParseResult<TubeShelfState> {
  const sorted = sortCategoriesByOrder(state.categories);
  const currentIndex = sorted.findIndex((cat) => cat.id === categoryId);
  if (currentIndex === -1) {
    return { ok: false, error: createCategoryNotFoundError() };
  }

  const targetIndex = direction === "up" ? currentIndex - 1 : currentIndex + 1;
  if (targetIndex < 0 || targetIndex >= sorted.length) {
    return {
      ok: true,
      value: withUpdatedState(
        state,
        normalizeCategoryOrders(sorted),
        cloneChannels(state.channels),
      ),
    };
  }

  const currentItem = sorted[currentIndex];
  const targetItem = sorted[targetIndex];
  if (!currentItem || !targetItem) {
    return { ok: false, error: createCategoryNotFoundError() };
  }

  sorted[currentIndex] = targetItem;
  sorted[targetIndex] = currentItem;

  return {
    ok: true,
    value: withUpdatedState(
      state,
      normalizeCategoryOrders(sorted),
      cloneChannels(state.channels),
    ),
  };
}

/**
 * Deletes a category and strips its ID from every channel's `categoryIds`.
 */
export function deleteCategory(
  state: TubeShelfState,
  categoryId: string,
): ParseResult<TubeShelfState> {
  const found = state.categories.some((cat) => cat.id === categoryId);
  if (!found) {
    return { ok: false, error: createCategoryNotFoundError() };
  }

  const remaining = sortCategoriesByOrder(
    state.categories.filter((cat) => cat.id !== categoryId),
  );
  const nextChannels = state.channels.map((ch) => ({
    ...ch,
    categoryIds: ch.categoryIds.filter((id) => id !== categoryId),
  }));

  return {
    ok: true,
    value: withUpdatedState(
      state,
      normalizeCategoryOrders(remaining),
      nextChannels,
    ),
  };
}

/**
 * Toggles or sets `trackRssToday` on an existing category.
 */
export function toggleCategoryRssTrack(
  state: TubeShelfState,
  categoryId: string,
  trackRssToday?: boolean,
): ParseResult<TubeShelfState> {
  const found = state.categories.some((cat) => cat.id === categoryId);
  if (!found) {
    return { ok: false, error: createCategoryNotFoundError() };
  }

  const nextCategories = state.categories.map((cat) =>
    cat.id === categoryId
      ? {
          ...cat,
          trackRssToday:
            trackRssToday !== undefined ? trackRssToday : !cat.trackRssToday,
        }
      : { ...cat },
  );

  return {
    ok: true,
    value: withUpdatedState(
      state,
      nextCategories,
      cloneChannels(state.channels),
    ),
  };
}

/**
 * Toggles `favorite` on an existing channel.
 */
export function toggleChannelFavorite(
  state: TubeShelfState,
  channelId: string,
): ParseResult<TubeShelfState> {
  const found = state.channels.some((ch) => ch.id === channelId);
  if (!found) {
    return { ok: false, error: createChannelNotFoundError() };
  }

  const nextChannels = state.channels.map((ch) =>
    ch.id === channelId
      ? {
          ...ch,
          favorite: !ch.favorite,
          categoryIds: [...ch.categoryIds],
        }
      : {
          ...ch,
          categoryIds: [...ch.categoryIds],
        },
  );

  return {
    ok: true,
    value: withUpdatedState(
      state,
      state.categories.map((cat) => ({ ...cat })),
      nextChannels,
    ),
  };
}

/**
 * Sets a channel's category memberships, deduplicating and filtering to existing category IDs.
 */
export function setChannelCategories(
  state: TubeShelfState,
  channelId: string,
  categoryIds: readonly string[],
): ParseResult<TubeShelfState> {
  const found = state.channels.some((ch) => ch.id === channelId);
  if (!found) {
    return { ok: false, error: createChannelNotFoundError() };
  }

  const validCategoryIds = new Set(state.categories.map((cat) => cat.id));
  const sanitizedIds: string[] = [];
  const seen = new Set<string>();
  for (const id of categoryIds) {
    if (validCategoryIds.has(id) && !seen.has(id)) {
      seen.add(id);
      sanitizedIds.push(id);
    }
  }

  const nextChannels = state.channels.map((ch) =>
    ch.id === channelId
      ? {
          ...ch,
          categoryIds: sanitizedIds,
        }
      : {
          ...ch,
          categoryIds: [...ch.categoryIds],
        },
  );

  return {
    ok: true,
    value: withUpdatedState(
      state,
      state.categories.map((cat) => ({ ...cat })),
      nextChannels,
    ),
  };
}

/**
 * Selects all channels marked as favorite.
 */
export function getFavoriteChannels(state: TubeShelfState): ChannelRecord[] {
  return state.channels.filter((ch) => ch.favorite);
}

/**
 * Selects all channels without any assigned category.
 */
export function getUncategorizedChannels(
  state: TubeShelfState,
): ChannelRecord[] {
  return state.channels.filter((ch) => ch.categoryIds.length === 0);
}

/**
 * Selects all channels assigned to the given category ID.
 */
export function getChannelsInCategory(
  state: TubeShelfState,
  categoryId: string,
): ChannelRecord[] {
  return state.channels.filter((ch) => ch.categoryIds.includes(categoryId));
}

function deduplicateChannelIds(channelIds: readonly string[]): Set<string> {
  const uniqueIds = new Set<string>();
  for (const id of channelIds) {
    const trimmed = id.trim();
    if (trimmed.length > 0) {
      uniqueIds.add(trimmed);
    }
  }
  return uniqueIds;
}

/**
 * Adds or removes a category assignment across multiple channels immutably.
 */
export function bulkAssignCategory(
  state: TubeShelfState,
  input: BulkAssignCategoryInput,
): BulkMutationResult {
  const categoryExists = state.categories.some(
    (cat) => cat.id === input.categoryId,
  );
  if (!categoryExists) {
    return { ok: false, error: createCategoryNotFoundError() };
  }

  const targetIds = deduplicateChannelIds(input.channelIds);
  let affectedCount = 0;

  const nextChannels = state.channels.map((ch) => {
    if (!targetIds.has(ch.id)) {
      return {
        ...ch,
        categoryIds: [...ch.categoryIds],
      };
    }

    if (input.mode === "add") {
      if (ch.categoryIds.includes(input.categoryId)) {
        return {
          ...ch,
          categoryIds: [...ch.categoryIds],
        };
      }
      affectedCount += 1;
      return {
        ...ch,
        categoryIds: [...ch.categoryIds, input.categoryId],
      };
    }

    if (!ch.categoryIds.includes(input.categoryId)) {
      return {
        ...ch,
        categoryIds: [...ch.categoryIds],
      };
    }
    affectedCount += 1;
    return {
      ...ch,
      categoryIds: ch.categoryIds.filter((id) => id !== input.categoryId),
    };
  });

  return {
    ok: true,
    state: withUpdatedState(
      state,
      state.categories.map((cat) => ({ ...cat })),
      nextChannels,
    ),
    affectedCount,
  };
}

/**
 * Sets `favorite` across multiple channels immutably.
 */
export function bulkSetFavorite(
  state: TubeShelfState,
  input: BulkSetFavoriteInput,
): BulkMutationResult {
  const targetIds = deduplicateChannelIds(input.channelIds);
  let affectedCount = 0;

  const nextChannels = state.channels.map((ch) => {
    if (targetIds.has(ch.id) && ch.favorite !== input.favorite) {
      affectedCount += 1;
      return {
        ...ch,
        favorite: input.favorite,
        categoryIds: [...ch.categoryIds],
      };
    }
    return {
      ...ch,
      categoryIds: [...ch.categoryIds],
    };
  });

  return {
    ok: true,
    state: withUpdatedState(
      state,
      state.categories.map((cat) => ({ ...cat })),
      nextChannels,
    ),
    affectedCount,
  };
}

/**
 * Inserts a newly scanned channel or updates metadata of an existing channel immutably.
 */
export function upsertChannel(
  state: TubeShelfState,
  scanned: ScannedChannel,
  nowIso: string,
): ParseResult<TubeShelfState> {
  if (!isValidChannelId(scanned.id)) {
    return { ok: false, error: createInvalidChannelIdError() };
  }

  const cleanHandle = scanned.handle.trim();
  const cleanName = scanned.name.trim() || cleanHandle || scanned.id;
  const cleanUrl = normalizeYoutubeChannelUrl(scanned.url, scanned.id);
  const cleanAvatar = normalizeChannelAvatarUrl(scanned.avatarUrl);

  const existingIndex = state.channels.findIndex((ch) => ch.id === scanned.id);
  const nextChannels = cloneChannels(state.channels);

  if (existingIndex === -1) {
    nextChannels.push({
      id: scanned.id,
      name: cleanName,
      handle: cleanHandle,
      url: cleanUrl,
      avatarUrl: cleanAvatar,
      favorite: false,
      categoryIds: [],
      addedAt: nowIso,
      updatedAt: nowIso,
    });
  } else {
    const existing = nextChannels[existingIndex];
    if (existing) {
      nextChannels[existingIndex] = {
        ...existing,
        name:
          scanned.name.trim() || existing.name || cleanHandle || existing.id,
        handle: cleanHandle || existing.handle,
        url:
          cleanUrl !== `https://www.youtube.com/channel/${scanned.id}`
            ? cleanUrl
            : existing.url || cleanUrl,
        avatarUrl: cleanAvatar || existing.avatarUrl,
        updatedAt: nowIso,
      };
    }
  }

  return {
    ok: true,
    value: withUpdatedState(
      state,
      state.categories.map((cat) => ({ ...cat })),
      nextChannels,
    ),
  };
}
