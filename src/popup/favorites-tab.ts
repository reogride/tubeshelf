import {
  type CategoryRecord,
  type ChannelRecord,
  filterChannelsByQuery,
  getFavoriteChannels,
  type TubeShelfState,
} from "../domain";
import { t } from "../shared";
import { createChannelRow, createCloseIcon, createTodayBadge } from "../ui";
import {
  createEmptyState,
  createLoadMoreButton,
  createSectionHeading,
  PAGE_SIZE,
  type PopupContext,
} from "./state";

function buildAssignPopover(
  ctx: PopupContext,
  channel: ChannelRecord,
  sortedCategories: readonly CategoryRecord[],
): HTMLDivElement {
  const { doc, uiState, actions } = ctx;
  const popover = doc.createElement("div");
  popover.className = "ts-assign-popover";

  const header = doc.createElement("div");
  header.className = "ts-assign-header";

  const title = doc.createElement("span");
  title.className = "ts-assign-title";
  title.textContent = t("popupAssignHeader", channel.name);

  const closeBtn = doc.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "ts-icon-btn";
  closeBtn.title = t("commonClose");
  closeBtn.setAttribute("aria-label", t("popupAssignCloseAria"));
  closeBtn.appendChild(createCloseIcon(13));
  closeBtn.addEventListener("click", () => {
    uiState.assigningChannelKey = null;
    actions.renderBody();
  });

  header.append(title, closeBtn);
  popover.appendChild(header);

  if (sortedCategories.length === 0) {
    const msg = doc.createElement("p");
    msg.className = "ts-meta";
    msg.textContent = t("popupAssignEmpty");
    popover.appendChild(msg);
    return popover;
  }

  const list = doc.createElement("div");
  list.className = "ts-assign-list";

  for (const cat of sortedCategories) {
    const label = doc.createElement("label");
    label.className = "ts-assign-item";

    const checkbox = doc.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = channel.categoryIds.includes(cat.id);
    checkbox.addEventListener("change", () => {
      const nextIds = new Set(channel.categoryIds);
      if (checkbox.checked) {
        nextIds.add(cat.id);
      } else {
        nextIds.delete(cat.id);
      }
      void actions.handleSetChannelCategories(channel.id, Array.from(nextIds));
    });

    const dot = doc.createElement("span");
    dot.className = "ts-cat-color-dot";
    dot.style.backgroundColor = cat.color;

    const text = doc.createElement("span");
    text.className = "ts-cat-name";
    text.textContent = cat.name;

    label.append(checkbox, dot, text);
    list.appendChild(label);
  }

  popover.appendChild(list);
  return popover;
}

function buildChannelRightSlot(
  ctx: PopupContext,
  channel: ChannelRecord,
): HTMLDivElement {
  const { doc, uiState, actions } = ctx;
  const slot = doc.createElement("div");
  slot.className = "ts-channel-right-slot";

  const todayCount = uiState.todaySummary?.channelCounts[channel.id] ?? 0;
  if (todayCount > 0) {
    slot.appendChild(createTodayBadge({ count: todayCount }));
  }

  const rssCopyBtn = doc.createElement("button");
  rssCopyBtn.type = "button";
  rssCopyBtn.className = "ts-rss-copy-btn";
  rssCopyBtn.textContent = t("popupRssButtonLabel");
  rssCopyBtn.title = t("popupRssCopyTitle");
  rssCopyBtn.setAttribute("aria-label", t("popupRssCopyAria", channel.name));
  rssCopyBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    void actions.copySingleChannelRss(channel);
  });
  slot.appendChild(rssCopyBtn);

  return slot;
}

export function renderChannelRowWithPopover(
  ctx: PopupContext,
  channel: ChannelRecord,
  sortedCategories: readonly CategoryRecord[],
  rowKey: string,
  compact = false,
): HTMLElement {
  const { doc, uiState, actions } = ctx;
  const wrapper = doc.createElement("div");
  wrapper.className = "ts-list";

  const row = createChannelRow({
    channel,
    categories: sortedCategories,
    compact,
    rightSlot: buildChannelRightSlot(ctx, channel),
    onOpen: (target) => {
      void actions.openChannelTab(target);
    },
    onToggleFavorite: (target) => {
      void actions.handleToggleFavorite(target);
    },
    onAssignCategories: () => {
      uiState.assigningChannelKey =
        uiState.assigningChannelKey === rowKey ? null : rowKey;
      actions.renderBody();
    },
  });
  wrapper.appendChild(row);

  if (uiState.assigningChannelKey === rowKey) {
    wrapper.appendChild(buildAssignPopover(ctx, channel, sortedCategories));
  }

  return wrapper;
}

/**
 * Renders the Favorites tab (including chosung cross-search across favorites and all subscriptions).
 */
export function renderFavoritesTab(
  ctx: PopupContext,
  container: HTMLElement,
  state: TubeShelfState,
  sortedCategories: readonly CategoryRecord[],
): void {
  const { doc, uiState, actions } = ctx;
  const trimmedQuery = uiState.query.trim();
  const favorites = getFavoriteChannels(state);

  if (trimmedQuery.length === 0) {
    if (favorites.length === 0) {
      const msg =
        state.channels.length === 0
          ? t("popupFavEmptyNoSync")
          : t("popupFavEmptyNoFavs");
      container.appendChild(createEmptyState(doc, msg));
      return;
    }

    const visibleFavs = favorites.slice(0, uiState.favLimit);
    const list = doc.createElement("div");
    list.className = "ts-list";
    for (const channel of visibleFavs) {
      list.appendChild(
        renderChannelRowWithPopover(
          ctx,
          channel,
          sortedCategories,
          `fav:${channel.id}`,
        ),
      );
    }
    container.appendChild(list);

    if (favorites.length > uiState.favLimit) {
      container.appendChild(
        createLoadMoreButton(doc, favorites.length - uiState.favLimit, () => {
          uiState.favLimit += PAGE_SIZE;
          actions.renderBody();
        }),
      );
    }
    return;
  }

  // Non-empty query: show matching favorites + matching all subscriptions
  const matchedFavs = filterChannelsByQuery(favorites, trimmedQuery);
  const favIdSet = new Set(favorites.map((ch) => ch.id));
  const nonFavChannels = state.channels.filter((ch) => !favIdSet.has(ch.id));
  const matchedAll = filterChannelsByQuery(nonFavChannels, trimmedQuery);

  if (matchedFavs.length === 0 && matchedAll.length === 0) {
    container.appendChild(createEmptyState(doc, t("popupSearchNoMatch")));
    return;
  }

  if (matchedFavs.length > 0) {
    container.appendChild(
      createSectionHeading(
        doc,
        t("popupSectionFavMatches", matchedFavs.length),
      ),
    );
    const favList = doc.createElement("div");
    favList.className = "ts-list";
    for (const channel of matchedFavs.slice(0, uiState.favLimit)) {
      favList.appendChild(
        renderChannelRowWithPopover(
          ctx,
          channel,
          sortedCategories,
          `fav:${channel.id}`,
        ),
      );
    }
    container.appendChild(favList);

    if (matchedFavs.length > uiState.favLimit) {
      container.appendChild(
        createLoadMoreButton(doc, matchedFavs.length - uiState.favLimit, () => {
          uiState.favLimit += PAGE_SIZE;
          actions.renderBody();
        }),
      );
    }
  }

  if (matchedAll.length > 0) {
    container.appendChild(
      createSectionHeading(doc, t("popupSectionAllMatches", matchedAll.length)),
    );
    const allList = doc.createElement("div");
    allList.className = "ts-list";
    for (const channel of matchedAll.slice(0, uiState.searchAllLimit)) {
      allList.appendChild(
        renderChannelRowWithPopover(
          ctx,
          channel,
          sortedCategories,
          `all:${channel.id}`,
        ),
      );
    }
    container.appendChild(allList);

    if (matchedAll.length > uiState.searchAllLimit) {
      container.appendChild(
        createLoadMoreButton(
          doc,
          matchedAll.length - uiState.searchAllLimit,
          () => {
            uiState.searchAllLimit += PAGE_SIZE;
            actions.renderBody();
          },
        ),
      );
    }
  }
}
