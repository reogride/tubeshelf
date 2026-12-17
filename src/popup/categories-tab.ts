import {
  areAllIdsSelected,
  type CategoryRecord,
  filterChannelsByQuery,
  getChannelsInCategory,
  getUncategorizedChannels,
  type TubeShelfState,
  toggleAllVisibleSelection,
} from "../domain";
import { t } from "../shared";
import {
  createArrowDownIcon,
  createArrowUpIcon,
  createAvatar,
  createBellIcon,
  createCheckSquareIcon,
  createChevronIcon,
  createCloseIcon,
  createColorSwatches,
  createEditIcon,
  createPlusIcon,
  createSearchInput,
  createTodayBadge,
  createTrashIcon,
} from "../ui";
import { renderChannelRowWithPopover } from "./favorites-tab";
import {
  createEmptyState,
  createLoadMoreButton,
  PAGE_SIZE,
  type PopupContext,
} from "./state";

function renderBulkPicker(
  ctx: PopupContext,
  state: TubeShelfState,
  cat: CategoryRecord,
): HTMLDivElement {
  const { doc, uiState, actions } = ctx;
  const picker = doc.createElement("div");
  picker.className = "ts-bulk-picker";

  const pickerHeader = doc.createElement("div");
  pickerHeader.className = "ts-assign-header";

  const pickerTitle = doc.createElement("span");
  pickerTitle.className = "ts-assign-title";
  pickerTitle.textContent = t("popupBulkPickerTitle", cat.name);

  const closePickerBtn = doc.createElement("button");
  closePickerBtn.type = "button";
  closePickerBtn.className = "ts-icon-btn";
  closePickerBtn.title = t("commonClose");
  closePickerBtn.setAttribute("aria-label", t("popupBulkPickerCloseAria"));
  closePickerBtn.appendChild(createCloseIcon(13));
  closePickerBtn.addEventListener("click", () => {
    uiState.bulkPickerCategoryId = null;
    uiState.bulkPickerQuery = "";
    uiState.bulkPickerSelectedIds.clear();
    actions.renderBody();
  });

  pickerHeader.append(pickerTitle, closePickerBtn);

  const pickerBody = doc.createElement("div");
  pickerBody.className = "ts-list";

  function refreshPickerBody(): void {
    pickerBody.replaceChildren();
    const candidates = filterChannelsByQuery(
      state.channels,
      uiState.bulkPickerQuery,
    );
    const candidateIds = candidates.map((ch) => ch.id);

    const pickerControls = doc.createElement("div");
    pickerControls.className = "ts-row-between";

    const allMatchedSelected = areAllIdsSelected(
      uiState.bulkPickerSelectedIds,
      candidateIds,
    );

    const selectAllBtn = doc.createElement("button");
    selectAllBtn.type = "button";
    selectAllBtn.className = "ts-btn ts-btn-sm";
    selectAllBtn.disabled = candidates.length === 0;
    selectAllBtn.textContent = allMatchedSelected
      ? t("commonClearSelection")
      : t("popupBulkPickerSelectAll", candidates.length);
    selectAllBtn.addEventListener("click", () => {
      toggleAllVisibleSelection(uiState.bulkPickerSelectedIds, candidateIds);
      refreshPickerBody();
    });

    const selectedHint = doc.createElement("span");
    selectedHint.className = "ts-meta";
    selectedHint.textContent = t(
      "commonSelectedCount",
      uiState.bulkPickerSelectedIds.size,
    );

    pickerControls.append(selectAllBtn, selectedHint);
    pickerBody.appendChild(pickerControls);

    if (candidates.length === 0) {
      pickerBody.appendChild(
        createEmptyState(
          doc,
          state.channels.length === 0
            ? t("popupBulkPickerNoSynced")
            : t("popupSearchNoMatch"),
        ),
      );
    } else {
      const list = doc.createElement("div");
      list.className = "ts-bulk-picker-list";

      const visibleCandidates = candidates.slice(0, uiState.bulkPickerLimit);
      for (const ch of visibleCandidates) {
        const itemLabel = doc.createElement("label");
        itemLabel.className = "ts-bulk-picker-item";

        const checkbox = doc.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = uiState.bulkPickerSelectedIds.has(ch.id);
        checkbox.addEventListener("change", () => {
          if (checkbox.checked) {
            uiState.bulkPickerSelectedIds.add(ch.id);
          } else {
            uiState.bulkPickerSelectedIds.delete(ch.id);
          }
          syncSelectionTexts();
        });

        const avatar = createAvatar({
          name: ch.name,
          avatarUrl: ch.avatarUrl,
          size: 22,
        });

        const textWrap = doc.createElement("div");
        textWrap.className = "ts-bulk-picker-info";

        const nameEl = doc.createElement("span");
        nameEl.className = "ts-bulk-picker-name";
        nameEl.textContent = ch.name;
        textWrap.appendChild(nameEl);

        if (ch.handle.trim().length > 0) {
          const handleEl = doc.createElement("span");
          handleEl.className = "ts-bulk-picker-handle";
          handleEl.textContent = ch.handle;
          textWrap.appendChild(handleEl);
        }

        itemLabel.append(checkbox, avatar, textWrap);

        if (ch.categoryIds.includes(cat.id)) {
          const badge = doc.createElement("span");
          badge.className = "ts-membership-badge";
          badge.textContent = t("popupBulkPickerAlreadyIn");
          itemLabel.appendChild(badge);
        }

        list.appendChild(itemLabel);
      }
      pickerBody.appendChild(list);

      if (candidates.length > uiState.bulkPickerLimit) {
        pickerBody.appendChild(
          createLoadMoreButton(
            doc,
            candidates.length - uiState.bulkPickerLimit,
            () => {
              uiState.bulkPickerLimit += PAGE_SIZE;
              refreshPickerBody();
            },
          ),
        );
      }
    }

    const submitBtn = doc.createElement("button");
    submitBtn.type = "button";
    submitBtn.className = "ts-btn ts-btn-primary ts-btn-full";

    function syncSelectionTexts(): void {
      const count = uiState.bulkPickerSelectedIds.size;
      const allSelectedNow = areAllIdsSelected(
        uiState.bulkPickerSelectedIds,
        candidateIds,
      );
      selectAllBtn.textContent = allSelectedNow
        ? t("commonClearSelection")
        : t("popupBulkPickerSelectAll", candidates.length);
      selectedHint.textContent = t("commonSelectedCount", count);
      submitBtn.disabled = count === 0;
      submitBtn.textContent = t("popupBulkPickerSubmit", count);
    }

    syncSelectionTexts();

    submitBtn.addEventListener("click", async () => {
      const ids = Array.from(uiState.bulkPickerSelectedIds);
      if (ids.length === 0) return;
      submitBtn.disabled = true;
      const affected = await actions.handleBulkAssignCategory(
        ids,
        cat.id,
        "add",
      );
      if (affected !== null) {
        uiState.bulkPickerCategoryId = null;
        uiState.bulkPickerQuery = "";
        uiState.bulkPickerSelectedIds.clear();
        actions.renderBody();
        actions.showStatus(
          affected > 0
            ? t("popupBulkAssignSuccess", [cat.name, affected])
            : t("popupBulkAssignAlready", cat.name),
        );
      } else {
        submitBtn.disabled = false;
      }
    });

    pickerBody.appendChild(submitBtn);
  }

  const pickerSearch = createSearchInput({
    placeholder: t("popupBulkPickerSearchPlaceholder"),
    value: uiState.bulkPickerQuery,
    onInput: (value) => {
      uiState.bulkPickerQuery = value;
      uiState.bulkPickerLimit = PAGE_SIZE;
      refreshPickerBody();
    },
  });

  refreshPickerBody();
  picker.append(pickerHeader, pickerSearch.element, pickerBody);
  return picker;
}

function renderUncategorizedSection(
  ctx: PopupContext,
  container: HTMLElement,
  sortedCategories: readonly CategoryRecord[],
  uncategorized: ReturnType<typeof getUncategorizedChannels>,
  trimmedQuery: string,
): void {
  const { doc, uiState, actions } = ctx;
  const filteredUncat = filterChannelsByQuery(uncategorized, trimmedQuery);
  if (filteredUncat.length === 0) {
    const emptyText =
      uncategorized.length === 0 ? t("popupUncatNone") : t("popupUncatNoMatch");
    container.appendChild(createEmptyState(doc, emptyText));
    return;
  }

  const visibleUncat = filteredUncat.slice(0, uiState.uncatLimit);
  const visibleIds = visibleUncat.map((ch) => ch.id);

  const uncatToolbar = doc.createElement("div");
  uncatToolbar.className = "ts-row-between";

  const bulkToggleBtn = doc.createElement("button");
  bulkToggleBtn.type = "button";
  bulkToggleBtn.className = "ts-chip-btn ts-chip-icon";
  bulkToggleBtn.setAttribute(
    "aria-pressed",
    uiState.uncatBulkMode ? "true" : "false",
  );
  bulkToggleBtn.append(
    createCheckSquareIcon(13),
    doc.createTextNode(t("popupUncatBulkToggle")),
  );
  bulkToggleBtn.addEventListener("click", () => {
    uiState.uncatBulkMode = !uiState.uncatBulkMode;
    if (!uiState.uncatBulkMode) {
      uiState.uncatSelectedIds.clear();
    }
    uiState.assigningChannelKey = null;
    actions.renderBody();
  });

  uncatToolbar.appendChild(bulkToggleBtn);

  let selectVisibleBtn: HTMLButtonElement | null = null;
  if (uiState.uncatBulkMode) {
    selectVisibleBtn = doc.createElement("button");
    selectVisibleBtn.type = "button";
    selectVisibleBtn.className = "ts-btn ts-btn-sm";
    uncatToolbar.appendChild(selectVisibleBtn);
  }

  container.appendChild(uncatToolbar);

  const list = doc.createElement("div");
  list.className = "ts-list";

  const rowCheckboxes = new Map<string, HTMLInputElement>();

  for (const channel of visibleUncat) {
    if (!uiState.uncatBulkMode) {
      list.appendChild(
        renderChannelRowWithPopover(
          ctx,
          channel,
          sortedCategories,
          `uncat:${channel.id}`,
        ),
      );
      continue;
    }

    const selectRow = doc.createElement("div");
    selectRow.className = "ts-select-row";

    const checkbox = doc.createElement("input");
    checkbox.type = "checkbox";
    checkbox.className = "ts-row-checkbox";
    checkbox.checked = uiState.uncatSelectedIds.has(channel.id);
    checkbox.setAttribute(
      "aria-label",
      t("commonSelectChannelAria", channel.name),
    );
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) {
        uiState.uncatSelectedIds.add(channel.id);
      } else {
        uiState.uncatSelectedIds.delete(channel.id);
      }
      syncUncatBulkBar();
    });
    rowCheckboxes.set(channel.id, checkbox);

    const rowWrap = doc.createElement("div");
    rowWrap.className = "ts-select-row-content";
    rowWrap.appendChild(
      renderChannelRowWithPopover(
        ctx,
        channel,
        sortedCategories,
        `uncat:${channel.id}`,
      ),
    );

    selectRow.append(checkbox, rowWrap);
    list.appendChild(selectRow);
  }
  container.appendChild(list);

  if (filteredUncat.length > uiState.uncatLimit) {
    container.appendChild(
      createLoadMoreButton(
        doc,
        filteredUncat.length - uiState.uncatLimit,
        () => {
          uiState.uncatLimit += PAGE_SIZE;
          actions.renderBody();
        },
      ),
    );
  }

  let stickyCountEl: HTMLSpanElement | null = null;
  let stickyAssignBtn: HTMLButtonElement | null = null;
  let stickyFavBtn: HTMLButtonElement | null = null;
  let stickyCatSelect: HTMLSelectElement | null = null;

  function syncUncatBulkBar(): void {
    if (selectVisibleBtn) {
      const allVisibleSelected = areAllIdsSelected(
        uiState.uncatSelectedIds,
        visibleIds,
      );
      selectVisibleBtn.textContent = allVisibleSelected
        ? t("commonClearSelection")
        : t("commonSelectAllVisible");
    }

    const count = uiState.uncatSelectedIds.size;
    if (stickyCountEl) {
      stickyCountEl.textContent = t("commonSelectedCount", count);
    }
    if (stickyAssignBtn) {
      stickyAssignBtn.disabled =
        count === 0 || uiState.uncatBulkTargetCategoryId.length === 0;
    }
    if (stickyFavBtn) {
      stickyFavBtn.disabled = count === 0;
    }
  }

  if (uiState.uncatBulkMode) {
    if (selectVisibleBtn) {
      selectVisibleBtn.addEventListener("click", () => {
        const selected = toggleAllVisibleSelection(
          uiState.uncatSelectedIds,
          visibleIds,
        );
        for (const id of visibleIds) {
          const box = rowCheckboxes.get(id);
          if (box) box.checked = selected;
        }
        syncUncatBulkBar();
      });
    }

    const stickyBar = doc.createElement("div");
    stickyBar.className = "ts-sticky-bulk-bar";

    const topRow = doc.createElement("div");
    topRow.className = "ts-row-between";

    stickyCountEl = doc.createElement("span");
    stickyCountEl.className = "ts-bulk-count";

    const clearSelBtn = doc.createElement("button");
    clearSelBtn.type = "button";
    clearSelBtn.className = "ts-btn ts-btn-sm";
    clearSelBtn.textContent = t("commonClearSelection");
    clearSelBtn.addEventListener("click", () => {
      uiState.uncatSelectedIds.clear();
      for (const box of rowCheckboxes.values()) {
        box.checked = false;
      }
      syncUncatBulkBar();
    });

    topRow.append(stickyCountEl, clearSelBtn);

    const actionsRow = doc.createElement("div");
    actionsRow.className = "ts-row";

    stickyCatSelect = doc.createElement("select");
    stickyCatSelect.className = "ts-select";
    stickyCatSelect.setAttribute(
      "aria-label",
      t("popupUncatSelectCategoryAria"),
    );

    if (sortedCategories.length === 0) {
      const emptyOpt = doc.createElement("option");
      emptyOpt.value = "";
      emptyOpt.textContent = t("commonNoCategories");
      stickyCatSelect.appendChild(emptyOpt);
      stickyCatSelect.disabled = true;
    } else {
      for (const cat of sortedCategories) {
        const opt = doc.createElement("option");
        opt.value = cat.id;
        opt.textContent = cat.name;
        opt.selected = cat.id === uiState.uncatBulkTargetCategoryId;
        stickyCatSelect.appendChild(opt);
      }
      stickyCatSelect.addEventListener("change", () => {
        if (stickyCatSelect) {
          uiState.uncatBulkTargetCategoryId = stickyCatSelect.value;
          syncUncatBulkBar();
        }
      });
    }

    stickyAssignBtn = doc.createElement("button");
    stickyAssignBtn.type = "button";
    stickyAssignBtn.className = "ts-btn ts-btn-primary";
    stickyAssignBtn.textContent = t("popupUncatAssignButton");
    stickyAssignBtn.addEventListener("click", async () => {
      const ids = Array.from(uiState.uncatSelectedIds);
      const targetId = uiState.uncatBulkTargetCategoryId;
      if (ids.length === 0 || !targetId) return;
      const targetCatName =
        sortedCategories.find((c) => c.id === targetId)?.name ??
        t("managerViewFallbackCat");
      const affected = await actions.handleBulkAssignCategory(
        ids,
        targetId,
        "add",
      );
      if (affected !== null) {
        uiState.uncatSelectedIds.clear();
        actions.renderBody();
        actions.showStatus(
          t("popupBulkAssignSuccess", [targetCatName, affected]),
        );
      }
    });

    stickyFavBtn = doc.createElement("button");
    stickyFavBtn.type = "button";
    stickyFavBtn.className = "ts-btn";
    stickyFavBtn.textContent = t("managerViewFav");
    stickyFavBtn.addEventListener("click", async () => {
      const ids = Array.from(uiState.uncatSelectedIds);
      if (ids.length === 0) return;
      const affected = await actions.handleBulkSetFavorite(ids, true);
      if (affected !== null) {
        uiState.uncatSelectedIds.clear();
        actions.renderBody();
        actions.showStatus(
          affected > 0
            ? t("popupBulkFavAdded", affected)
            : t("popupBulkFavAlready"),
        );
      }
    });

    actionsRow.append(stickyCatSelect, stickyAssignBtn, stickyFavBtn);
    stickyBar.append(topRow, actionsRow);
    container.appendChild(stickyBar);
    syncUncatBulkBar();
  }
}

/**
 * Renders the Categories tab (category CRUD accordion, bulk picker, and uncategorized bulk workspace).
 */
export function renderCategoriesTab(
  ctx: PopupContext,
  container: HTMLElement,
  state: TubeShelfState,
  sortedCategories: readonly CategoryRecord[],
): void {
  const { doc, uiState, toast, actions } = ctx;
  const uncategorized = getUncategorizedChannels(state);

  const chipsRow = doc.createElement("div");
  chipsRow.className = "ts-chips-row";

  const allChip = doc.createElement("button");
  allChip.type = "button";
  allChip.className = "ts-chip-btn";
  allChip.textContent = t("popupChipAllCategories");
  allChip.setAttribute(
    "aria-pressed",
    uiState.catFilterMode === "all" ? "true" : "false",
  );
  allChip.addEventListener("click", () => {
    uiState.catFilterMode = "all";
    uiState.assigningChannelKey = null;
    actions.renderBody();
  });

  const uncatChip = doc.createElement("button");
  uncatChip.type = "button";
  uncatChip.className = "ts-chip-btn";
  uncatChip.textContent = t("popupChipUncategorized", uncategorized.length);
  uncatChip.setAttribute(
    "aria-pressed",
    uiState.catFilterMode === "uncat" ? "true" : "false",
  );
  uncatChip.addEventListener("click", () => {
    uiState.catFilterMode = "uncat";
    uiState.assigningChannelKey = null;
    actions.renderBody();
  });

  chipsRow.append(allChip, uncatChip);
  container.appendChild(chipsRow);

  const trimmedQuery = uiState.query.trim();

  if (uiState.catFilterMode === "uncat") {
    renderUncategorizedSection(
      ctx,
      container,
      sortedCategories,
      uncategorized,
      trimmedQuery,
    );
    return;
  }

  // Create category form
  const createCard = doc.createElement("div");
  createCard.className = "ts-card";

  const createRow = doc.createElement("div");
  createRow.className = "ts-row";

  const newCatInput = doc.createElement("input");
  newCatInput.type = "text";
  newCatInput.className = "ts-input";
  newCatInput.placeholder = t("commonNewCategoryPlaceholder");
  newCatInput.setAttribute("aria-label", t("commonNewCategoryAria"));

  const addCatButton = doc.createElement("button");
  addCatButton.type = "button";
  addCatButton.className = "ts-btn ts-btn-primary";
  addCatButton.append(createPlusIcon(14), doc.createTextNode(t("commonAdd")));

  async function submitNewCategory(): Promise<void> {
    const ok = await actions.handleCreateCategory(
      newCatInput.value,
      uiState.newCategoryColor,
    );
    if (ok) {
      newCatInput.value = "";
    }
  }

  addCatButton.addEventListener("click", () => {
    void submitNewCategory();
  });
  newCatInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      void submitNewCategory();
    }
  });

  createRow.append(newCatInput, addCatButton);
  const swatches = createColorSwatches({
    selectedColor: uiState.newCategoryColor,
    onSelect: (color) => {
      uiState.newCategoryColor = color;
    },
  });
  createCard.append(createRow, swatches);
  container.appendChild(createCard);

  if (sortedCategories.length === 0) {
    container.appendChild(createEmptyState(doc, t("popupCategoriesEmpty")));
    return;
  }

  const catList = doc.createElement("div");
  catList.className = "ts-list";

  for (let index = 0; index < sortedCategories.length; index += 1) {
    const cat = sortedCategories[index];
    if (!cat) continue;

    const members = getChannelsInCategory(state, cat.id);
    const filteredMembers =
      trimmedQuery.length > 0
        ? filterChannelsByQuery(members, trimmedQuery)
        : members;

    if (trimmedQuery.length > 0 && filteredMembers.length === 0) {
      continue;
    }

    const isExpanded =
      trimmedQuery.length > 0 || uiState.expandedCategoryIds.has(cat.id);

    const card = doc.createElement("div");
    card.className = "ts-cat-card";

    const header = doc.createElement("div");
    header.className = "ts-cat-header";

    const toggleBtn = doc.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "ts-cat-toggle";
    toggleBtn.setAttribute("aria-expanded", isExpanded ? "true" : "false");

    const chevron = createChevronIcon(14, isExpanded ? "down" : "right");
    const colorDot = doc.createElement("span");
    colorDot.className = "ts-cat-color-dot";
    colorDot.style.backgroundColor = cat.color;

    const catName = doc.createElement("span");
    catName.className = "ts-cat-name";
    catName.textContent = cat.name;

    const catTodayCount = uiState.todaySummary?.categoryCounts[cat.id] ?? 0;

    const catCount = doc.createElement("span");
    catCount.className = "ts-cat-count";
    catCount.textContent =
      trimmedQuery.length > 0
        ? t("popupCategorySearchMemberCount", [
            filteredMembers.length,
            members.length,
          ])
        : t("commonCountItems", members.length);

    toggleBtn.append(chevron, colorDot, catName);
    if (catTodayCount > 0) {
      toggleBtn.appendChild(createTodayBadge({ count: catTodayCount }));
    }
    toggleBtn.appendChild(catCount);
    toggleBtn.addEventListener("click", () => {
      if (uiState.expandedCategoryIds.has(cat.id)) {
        uiState.expandedCategoryIds.delete(cat.id);
      } else {
        uiState.expandedCategoryIds.add(cat.id);
      }
      actions.renderBody();
    });

    const actionsRow = doc.createElement("div");
    actionsRow.className = "ts-cat-actions";

    const rssBtn = doc.createElement("button");
    rssBtn.type = "button";
    rssBtn.className = "ts-icon-btn ts-bell-btn";
    rssBtn.setAttribute("aria-pressed", cat.trackRssToday ? "true" : "false");
    rssBtn.title = cat.trackRssToday
      ? t("rssTrackOnTitle")
      : t("rssTrackOffTitle");
    rssBtn.setAttribute(
      "aria-label",
      cat.trackRssToday
        ? t("rssTrackOnAria", cat.name)
        : t("rssTrackOffAria", cat.name),
    );
    rssBtn.appendChild(createBellIcon(14, cat.trackRssToday));
    rssBtn.addEventListener("click", () => {
      const nextTrack = !cat.trackRssToday;
      void actions
        .handleUpdateCategory({
          categoryId: cat.id,
          trackRssToday: nextTrack,
        })
        .then((ok) => {
          if (ok) {
            toast.show(
              nextTrack
                ? t("popupRssTrackToggledOn", cat.name)
                : t("popupRssTrackToggledOff", cat.name),
              2500,
            );
            void actions.refreshTodayRss(false);
          }
        });
    });

    const upBtn = doc.createElement("button");
    upBtn.type = "button";
    upBtn.className = "ts-icon-btn";
    upBtn.disabled = index === 0;
    upBtn.title = t("popupMoveUp");
    upBtn.setAttribute("aria-label", t("popupMoveUpAria", cat.name));
    upBtn.appendChild(createArrowUpIcon(14));
    upBtn.addEventListener("click", () => {
      void actions.handleReorderCategory(cat.id, "up");
    });

    const downBtn = doc.createElement("button");
    downBtn.type = "button";
    downBtn.className = "ts-icon-btn";
    downBtn.disabled = index === sortedCategories.length - 1;
    downBtn.title = t("popupMoveDown");
    downBtn.setAttribute("aria-label", t("popupMoveDownAria", cat.name));
    downBtn.appendChild(createArrowDownIcon(14));
    downBtn.addEventListener("click", () => {
      void actions.handleReorderCategory(cat.id, "down");
    });

    const editBtn = doc.createElement("button");
    editBtn.type = "button";
    editBtn.className = "ts-icon-btn";
    editBtn.title = t("popupEditCategory");
    editBtn.setAttribute("aria-label", t("popupEditCategoryAria", cat.name));
    editBtn.appendChild(createEditIcon(14));
    editBtn.addEventListener("click", () => {
      uiState.editingCategoryId =
        uiState.editingCategoryId === cat.id ? null : cat.id;
      uiState.confirmDeleteCategoryId = null;
      actions.renderBody();
    });

    const deleteBtn = doc.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "ts-icon-btn";
    deleteBtn.title = t("popupDeleteCategory");
    deleteBtn.setAttribute(
      "aria-label",
      t("popupDeleteCategoryAria", cat.name),
    );
    deleteBtn.appendChild(createTrashIcon(14));
    deleteBtn.addEventListener("click", () => {
      uiState.confirmDeleteCategoryId =
        uiState.confirmDeleteCategoryId === cat.id ? null : cat.id;
      uiState.editingCategoryId = null;
      actions.renderBody();
    });

    actionsRow.append(rssBtn, upBtn, downBtn, editBtn, deleteBtn);
    header.append(toggleBtn, actionsRow);
    card.appendChild(header);

    if (uiState.confirmDeleteCategoryId === cat.id) {
      const confirmBox = doc.createElement("div");
      confirmBox.className = "ts-cat-confirm-box";

      const msg = doc.createElement("p");
      msg.className = "ts-meta";
      msg.textContent = t("popupDeleteCategoryConfirm", cat.name);

      const row = doc.createElement("div");
      row.className = "ts-row";

      const confirmBtn = doc.createElement("button");
      confirmBtn.type = "button";
      confirmBtn.className = "ts-btn ts-btn-danger";
      confirmBtn.textContent = t("commonDelete");
      confirmBtn.addEventListener("click", () => {
        void actions.handleDeleteCategory(cat.id);
      });

      const cancelBtn = doc.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "ts-btn";
      cancelBtn.textContent = t("commonCancel");
      cancelBtn.addEventListener("click", () => {
        uiState.confirmDeleteCategoryId = null;
        actions.renderBody();
      });

      row.append(confirmBtn, cancelBtn);
      confirmBox.append(msg, row);
      card.appendChild(confirmBox);
    }

    if (uiState.editingCategoryId === cat.id) {
      let editColor = cat.color;
      const editCategoryId = cat.id;
      const editBox = doc.createElement("div");
      editBox.className = "ts-cat-edit-box";

      const editInput = doc.createElement("input");
      editInput.type = "text";
      editInput.className = "ts-input";
      editInput.value = cat.name;
      editInput.setAttribute("aria-label", t("popupEditCategoryInputAria"));

      const editSwatches = createColorSwatches({
        selectedColor: editColor,
        onSelect: (color) => {
          editColor = color;
        },
      });

      const btnRow = doc.createElement("div");
      btnRow.className = "ts-row";

      const saveBtn = doc.createElement("button");
      saveBtn.type = "button";
      saveBtn.className = "ts-btn ts-btn-primary";
      saveBtn.textContent = t("commonSave");

      const cancelBtn = doc.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "ts-btn";
      cancelBtn.textContent = t("commonCancel");

      async function submitEdit(): Promise<void> {
        const trimmedName = editInput.value.trim();
        if (trimmedName.length === 0) {
          actions.showStatus(t("errCategoryNameEmpty"), "error");
          editInput.focus();
          return;
        }
        const ok = await actions.handleUpdateCategory({
          categoryId: editCategoryId,
          name: trimmedName,
          color: editColor,
        });
        if (ok) {
          uiState.editingCategoryId = null;
          actions.renderBody();
        }
      }

      saveBtn.addEventListener("click", () => {
        void submitEdit();
      });
      editInput.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          void submitEdit();
        }
      });
      cancelBtn.addEventListener("click", () => {
        uiState.editingCategoryId = null;
        actions.renderBody();
      });

      btnRow.append(saveBtn, cancelBtn);
      editBox.append(editInput, editSwatches, btnRow);
      card.appendChild(editBox);
    }

    if (isExpanded) {
      const subBar = doc.createElement("div");
      subBar.className = "ts-cat-subbar";

      const isPickerOpen = uiState.bulkPickerCategoryId === cat.id;
      const bulkAddBtn = doc.createElement("button");
      bulkAddBtn.type = "button";
      bulkAddBtn.className = "ts-btn ts-btn-sm";
      bulkAddBtn.setAttribute("aria-expanded", isPickerOpen ? "true" : "false");
      bulkAddBtn.append(
        createPlusIcon(13),
        doc.createTextNode(t("popupCategoryBulkAddBtn")),
      );
      bulkAddBtn.addEventListener("click", () => {
        if (uiState.bulkPickerCategoryId === cat.id) {
          uiState.bulkPickerCategoryId = null;
          uiState.bulkPickerQuery = "";
          uiState.bulkPickerSelectedIds.clear();
        } else {
          uiState.bulkPickerCategoryId = cat.id;
          uiState.bulkPickerQuery = "";
          uiState.bulkPickerSelectedIds.clear();
          uiState.bulkPickerLimit = PAGE_SIZE;
        }
        actions.renderBody();
      });

      subBar.appendChild(bulkAddBtn);
      card.appendChild(subBar);

      if (isPickerOpen) {
        card.appendChild(renderBulkPicker(ctx, state, cat));
      }

      if (filteredMembers.length === 0) {
        const emptyMsg = doc.createElement("p");
        emptyMsg.className = "ts-meta";
        emptyMsg.textContent = t("popupCategoryMembersEmpty");
        card.appendChild(emptyMsg);
      } else {
        const limit = uiState.categoryLimits.get(cat.id) ?? PAGE_SIZE;
        const memberList = doc.createElement("div");
        memberList.className = "ts-list";

        for (const member of filteredMembers.slice(0, limit)) {
          memberList.appendChild(
            renderChannelRowWithPopover(
              ctx,
              member,
              sortedCategories,
              `cat:${cat.id}:${member.id}`,
              true,
            ),
          );
        }
        card.appendChild(memberList);

        if (filteredMembers.length > limit) {
          card.appendChild(
            createLoadMoreButton(doc, filteredMembers.length - limit, () => {
              uiState.categoryLimits.set(cat.id, limit + PAGE_SIZE);
              actions.renderBody();
            }),
          );
        }
      }
    }

    catList.appendChild(card);
  }

  if (trimmedQuery.length > 0 && catList.childElementCount === 0) {
    container.appendChild(
      createEmptyState(doc, t("popupCategorySearchNoMatch")),
    );
    return;
  }

  container.appendChild(catList);
}
