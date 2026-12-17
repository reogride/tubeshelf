import { describe, expect, it } from "vitest";
import {
  bulkAssignCategory,
  bulkSetFavorite,
  CATEGORY_COLORS,
  type ChannelRecord,
  createCategory,
  createDefaultState,
  deleteCategory,
  getChannelsInCategory,
  getFavoriteChannels,
  getUncategorizedChannels,
  recolorCategory,
  renameCategory,
  reorderCategory,
  setChannelCategories,
  type TubeShelfState,
  toggleCategoryRssTrack,
  toggleChannelFavorite,
} from "../src/domain";

function makeStateWithChannels(): TubeShelfState {
  const channels: ChannelRecord[] = [
    {
      id: "UC_ch1",
      name: "노마드 코더",
      handle: "@nomadcoders",
      url: "https://www.youtube.com/@nomadcoders",
      avatarUrl: "",
      favorite: true,
      categoryIds: [],
      addedAt: "2026-03-01T00:00:00.000Z",
      updatedAt: "2026-03-01T00:00:00.000Z",
    },
    {
      id: "UC_ch2",
      name: "개발바닥",
      handle: "@devbadak",
      url: "https://www.youtube.com/@devbadak",
      avatarUrl: "",
      favorite: false,
      categoryIds: [],
      addedAt: "2026-03-01T00:00:00.000Z",
      updatedAt: "2026-03-01T00:00:00.000Z",
    },
  ];
  return {
    ...createDefaultState(),
    channels,
  };
}

describe("categories and favorites domain helpers", () => {
  it("creates categories with trimmed names, unique IDs, default color, and trackRssToday=false", () => {
    const initial = makeStateWithChannels();

    const r1 = createCategory(initial, { name: "  개발 · AI  " });
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;

    const r2 = createCategory(r1.value, {
      name: "과학",
      color: CATEGORY_COLORS[1],
    });
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;

    expect(r2.value.categories).toHaveLength(2);
    const [cat1, cat2] = r2.value.categories;
    expect(cat1?.name).toBe("개발 · AI");
    expect(cat1?.order).toBe(0);
    expect(cat1?.trackRssToday).toBe(false);
    expect(CATEGORY_COLORS).toContain(cat1?.color);
    expect(cat2?.name).toBe("과학");
    expect(cat2?.color).toBe(CATEGORY_COLORS[1]);
    expect(cat2?.order).toBe(1);
    expect(cat1?.id).not.toBe(cat2?.id);

    // Original state must remain immutable
    expect(initial.categories).toHaveLength(0);

    // Rejects blank name
    const bad = createCategory(initial, { name: "   " });
    expect(bad.ok).toBe(false);
  });

  it("renames, recolors, and toggles RSS tracking on categories", () => {
    const s0 = makeStateWithChannels();
    const s1 = createCategory(s0, { name: "개발" });
    if (!s1.ok) throw new Error("setup failed");
    const catId = s1.value.categories[0]?.id ?? "";

    const renamed = renameCategory(s1.value, catId, "  AI 개발  ");
    expect(renamed.ok).toBe(true);
    if (!renamed.ok) return;
    expect(renamed.value.categories[0]?.name).toBe("AI 개발");

    const badRename = renameCategory(renamed.value, catId, "  ");
    expect(badRename.ok).toBe(false);

    const recolored = recolorCategory(renamed.value, catId, "#A78BFA");
    expect(recolored.ok).toBe(true);
    if (!recolored.ok) return;
    expect(recolored.value.categories[0]?.color).toBe("#A78BFA");

    const badColor = recolorCategory(recolored.value, catId, "not-a-color");
    expect(badColor.ok).toBe(false);

    const toggledOn = toggleCategoryRssTrack(recolored.value, catId);
    expect(toggledOn.ok).toBe(true);
    if (!toggledOn.ok) return;
    expect(toggledOn.value.categories[0]?.trackRssToday).toBe(true);

    const explicitOff = toggleCategoryRssTrack(toggledOn.value, catId, false);
    expect(explicitOff.ok).toBe(true);
    if (!explicitOff.ok) return;
    expect(explicitOff.value.categories[0]?.trackRssToday).toBe(false);
  });

  it("reorders categories up/down and handles boundary no-ops safely", () => {
    let state = makeStateWithChannels();
    const r1 = createCategory(state, { name: "A" });
    if (!r1.ok) throw new Error("setup failed");
    const r2 = createCategory(r1.value, { name: "B" });
    if (!r2.ok) throw new Error("setup failed");
    const r3 = createCategory(r2.value, { name: "C" });
    if (!r3.ok) throw new Error("setup failed");
    state = r3.value;

    const idA = state.categories[0]?.id ?? "";
    const idB = state.categories[1]?.id ?? "";
    const idC = state.categories[2]?.id ?? "";

    // Move A up at top boundary -> remains A, B, C
    const topBoundary = reorderCategory(state, idA, "up");
    expect(topBoundary.ok).toBe(true);
    if (!topBoundary.ok) return;
    expect(topBoundary.value.categories.map((c) => c.id)).toEqual([
      idA,
      idB,
      idC,
    ]);

    // Move C down at bottom boundary -> remains A, B, C
    const bottomBoundary = reorderCategory(topBoundary.value, idC, "down");
    expect(bottomBoundary.ok).toBe(true);
    if (!bottomBoundary.ok) return;
    expect(bottomBoundary.value.categories.map((c) => c.id)).toEqual([
      idA,
      idB,
      idC,
    ]);

    // Move B up -> B, A, C with normalized orders 0, 1, 2
    const movedUp = reorderCategory(bottomBoundary.value, idB, "up");
    expect(movedUp.ok).toBe(true);
    if (!movedUp.ok) return;
    expect(
      movedUp.value.categories.map((c) => ({ id: c.id, order: c.order })),
    ).toEqual([
      { id: idB, order: 0 },
      { id: idA, order: 1 },
      { id: idC, order: 2 },
    ]);

    // Move B down -> A, B, C
    const movedDown = reorderCategory(movedUp.value, idB, "down");
    expect(movedDown.ok).toBe(true);
    if (!movedDown.ok) return;
    expect(movedDown.value.categories.map((c) => c.id)).toEqual([
      idA,
      idB,
      idC,
    ]);
  });

  it("assigns multi-category memberships, cascades deletes, toggles favorites, and queries selectors", () => {
    let state = makeStateWithChannels();
    const r1 = createCategory(state, { name: "개발" });
    if (!r1.ok) throw new Error("setup failed");
    const r2 = createCategory(r1.value, { name: "AI" });
    if (!r2.ok) throw new Error("setup failed");
    state = r2.value;

    const devId = state.categories[0]?.id ?? "";
    const aiId = state.categories[1]?.id ?? "";

    // Assign UC_ch1 to both + duplicate + nonexistent ID
    const assigned = setChannelCategories(state, "UC_ch1", [
      devId,
      aiId,
      devId,
      "cat_nonexistent",
    ]);
    expect(assigned.ok).toBe(true);
    if (!assigned.ok) return;

    expect(
      assigned.value.channels.find((c) => c.id === "UC_ch1")?.categoryIds,
    ).toEqual([devId, aiId]);

    expect(
      getChannelsInCategory(assigned.value, devId).map((c) => c.id),
    ).toEqual(["UC_ch1"]);
    expect(getUncategorizedChannels(assigned.value).map((c) => c.id)).toEqual([
      "UC_ch2",
    ]);

    // Toggle favorite on UC_ch2
    const favToggled = toggleChannelFavorite(assigned.value, "UC_ch2");
    expect(favToggled.ok).toBe(true);
    if (!favToggled.ok) return;
    expect(getFavoriteChannels(favToggled.value).map((c) => c.id)).toEqual([
      "UC_ch1",
      "UC_ch2",
    ]);

    // Delete devId -> cascades out of UC_ch1.categoryIds
    const deleted = deleteCategory(favToggled.value, devId);
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) return;

    expect(deleted.value.categories.map((c) => c.id)).toEqual([aiId]);
    expect(deleted.value.categories[0]?.order).toBe(0);
    expect(
      deleted.value.channels.find((c) => c.id === "UC_ch1")?.categoryIds,
    ).toEqual([aiId]);

    // Deleting missing category fails cleanly
    expect(deleteCategory(deleted.value, "missing").ok).toBe(false);
    expect(toggleChannelFavorite(deleted.value, "UC_missing").ok).toBe(false);
  });

  it("bulk assigns and removes categories with deduplication and validates categoryId", () => {
    let state = makeStateWithChannels();
    const r1 = createCategory(state, { name: "개발" });
    if (!r1.ok) throw new Error("setup failed");
    state = r1.value;
    const devId = state.categories[0]?.id ?? "";

    // Missing category fails
    const missingCat = bulkAssignCategory(state, {
      channelIds: ["UC_ch1"],
      categoryId: "cat_missing",
      mode: "add",
    });
    expect(missingCat.ok).toBe(false);

    // Add to both channels with duplicate IDs and nonexistent channel ID
    const added = bulkAssignCategory(state, {
      channelIds: ["UC_ch1", "UC_ch2", "UC_ch1", "UC_unknown"],
      categoryId: devId,
      mode: "add",
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.affectedCount).toBe(2);
    expect(
      added.state.channels.find((c) => c.id === "UC_ch1")?.categoryIds,
    ).toEqual([devId]);
    expect(
      added.state.channels.find((c) => c.id === "UC_ch2")?.categoryIds,
    ).toEqual([devId]);
    // Immutability check
    expect(state.channels[0]?.categoryIds).toEqual([]);

    // Re-adding same category to UC_ch1 does not duplicate and reports 0 affected
    const reAdded = bulkAssignCategory(added.state, {
      channelIds: ["UC_ch1"],
      categoryId: devId,
      mode: "add",
    });
    expect(reAdded.ok).toBe(true);
    if (!reAdded.ok) return;
    expect(reAdded.affectedCount).toBe(0);
    expect(
      reAdded.state.channels.find((c) => c.id === "UC_ch1")?.categoryIds,
    ).toEqual([devId]);

    // Remove from UC_ch2 only
    const removed = bulkAssignCategory(reAdded.state, {
      channelIds: ["UC_ch2", "UC_ch2"],
      categoryId: devId,
      mode: "remove",
    });
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    expect(removed.affectedCount).toBe(1);
    expect(
      removed.state.channels.find((c) => c.id === "UC_ch1")?.categoryIds,
    ).toEqual([devId]);
    expect(
      removed.state.channels.find((c) => c.id === "UC_ch2")?.categoryIds,
    ).toEqual([]);
  });

  it("bulk updates favorite status with deduplication and accurate affectedCount", () => {
    const initial = makeStateWithChannels();
    // Initial: UC_ch1 is favorite=true, UC_ch2 is favorite=false
    const favAll = bulkSetFavorite(initial, {
      channelIds: ["UC_ch1", "UC_ch2", "UC_ch2"],
      favorite: true,
    });
    expect(favAll.ok).toBe(true);
    if (!favAll.ok) return;
    expect(favAll.affectedCount).toBe(1);
    expect(favAll.state.channels.every((c) => c.favorite)).toBe(true);
    // Original state unchanged
    expect(initial.channels[1]?.favorite).toBe(false);

    const unfavFirst = bulkSetFavorite(favAll.state, {
      channelIds: ["UC_ch1"],
      favorite: false,
    });
    expect(unfavFirst.ok).toBe(true);
    if (!unfavFirst.ok) return;
    expect(unfavFirst.affectedCount).toBe(1);
    expect(
      unfavFirst.state.channels.find((c) => c.id === "UC_ch1")?.favorite,
    ).toBe(false);
    expect(
      unfavFirst.state.channels.find((c) => c.id === "UC_ch2")?.favorite,
    ).toBe(true);
  });
});
