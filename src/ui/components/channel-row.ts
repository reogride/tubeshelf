import type { CategoryRecord, ChannelRecord } from "../../domain";
import { t } from "../../shared";
import { createFolderIcon } from "../icons";
import { createAvatar } from "./avatar";
import { createCategoryPill } from "./category-pill";
import { createStarButton } from "./star-button";

export interface ChannelRowOptions {
  channel: ChannelRecord;
  categories: readonly CategoryRecord[];
  compact?: boolean;
  onOpen: (channel: ChannelRecord) => void;
  onToggleFavorite: (channel: ChannelRecord) => void;
  onAssignCategories?: (channel: ChannelRecord, anchor: HTMLElement) => void;
  rightSlot?: HTMLElement;
}

export function createChannelRow(options: ChannelRowOptions): HTMLDivElement {
  const { channel, categories, compact = false } = options;
  const categoryById = new Map<string, CategoryRecord>();
  for (const cat of categories) {
    categoryById.set(cat.id, cat);
  }

  const row = document.createElement("div");
  row.className = "ts-channel-row";
  row.dataset.compact = compact ? "true" : "false";

  const mainButton = document.createElement("button");
  mainButton.type = "button";
  mainButton.className = "ts-channel-main";
  mainButton.title = t("commonOpenChannelVideosTitle", channel.name);
  mainButton.addEventListener("click", () => {
    options.onOpen(channel);
  });

  const avatar = createAvatar({
    name: channel.name,
    avatarUrl: channel.avatarUrl,
    size: compact ? 24 : 28,
  });

  const info = document.createElement("div");
  info.className = "ts-channel-info";

  const nameEl = document.createElement("div");
  nameEl.className = "ts-channel-name";
  nameEl.textContent = channel.name;
  info.appendChild(nameEl);

  if (!compact) {
    const matchedCategories: CategoryRecord[] = [];
    for (const catId of channel.categoryIds) {
      const cat = categoryById.get(catId);
      if (cat) {
        matchedCategories.push(cat);
      }
    }

    if (matchedCategories.length > 0) {
      const pillsWrap = document.createElement("div");
      pillsWrap.className = "ts-channel-pills";
      for (const cat of matchedCategories) {
        pillsWrap.appendChild(
          createCategoryPill({ name: cat.name, color: cat.color }),
        );
      }
      info.appendChild(pillsWrap);
    } else if (channel.handle.trim().length > 0) {
      const handleEl = document.createElement("div");
      handleEl.className = "ts-channel-handle";
      handleEl.textContent = channel.handle;
      info.appendChild(handleEl);
    }
  }

  mainButton.append(avatar, info);

  const actions = document.createElement("div");
  actions.className = "ts-channel-actions";

  if (options.rightSlot) {
    actions.appendChild(options.rightSlot);
  }

  if (options.onAssignCategories) {
    const assignHandler = options.onAssignCategories;
    const assignButton = document.createElement("button");
    assignButton.type = "button";
    assignButton.className = "ts-icon-btn";
    assignButton.title = t("commonAssignCategories");
    assignButton.setAttribute(
      "aria-label",
      t("commonAssignCategoriesForChannel", channel.name),
    );
    assignButton.appendChild(createFolderIcon(14));
    assignButton.addEventListener("click", (event) => {
      event.stopPropagation();
      assignHandler(channel, assignButton);
    });
    actions.appendChild(assignButton);
  }

  const starButton = createStarButton({
    favorite: channel.favorite,
    onToggle: () => {
      options.onToggleFavorite(channel);
    },
  });
  actions.appendChild(starButton);

  row.append(mainButton, actions);
  return row;
}
