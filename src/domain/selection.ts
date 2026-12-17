/**
 * Removes any IDs from `selectedIds` that no longer exist in `validIds`.
 */
export function pruneSelectionSet(
  selectedIds: Set<string>,
  validIds: ReadonlySet<string>,
): void {
  for (const id of selectedIds) {
    if (!validIds.has(id)) {
      selectedIds.delete(id);
    }
  }
}

/**
 * Returns true when `visibleIds` is non-empty and every visible ID is selected.
 */
export function areAllIdsSelected(
  selectedIds: ReadonlySet<string>,
  visibleIds: readonly string[],
): boolean {
  if (visibleIds.length === 0) {
    return false;
  }
  return visibleIds.every((id) => selectedIds.has(id));
}

/**
 * Toggles selection for all `visibleIds`, returning the new selected state (`true` if selected, `false` if deselected).
 */
export function toggleAllVisibleSelection(
  selectedIds: Set<string>,
  visibleIds: readonly string[],
): boolean {
  if (areAllIdsSelected(selectedIds, visibleIds)) {
    for (const id of visibleIds) {
      selectedIds.delete(id);
    }
    return false;
  }

  for (const id of visibleIds) {
    selectedIds.add(id);
  }
  return true;
}

/**
 * Counts how many IDs from `visibleIds` are currently present in `selectedIds`.
 */
export function countSelectedVisible(
  selectedIds: ReadonlySet<string>,
  visibleIds: readonly string[],
): number {
  let count = 0;
  for (const id of visibleIds) {
    if (selectedIds.has(id)) {
      count += 1;
    }
  }
  return count;
}
