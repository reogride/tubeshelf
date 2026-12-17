import {
  areAllIdsSelected,
  type CollectedVideoItem,
  type CollectorPageKind,
  filterCollectedVideos,
  filterKstTodayVideos,
  formatKstTime,
  getKstDateKey,
  getSortedCategories,
  getTrackedRssChannelIds,
  type KstTodayFilterScope,
  type KstTodayVideoItem,
  NOTEBOOKLM_CHUNK_SIZE,
  splitVideoChunks,
  takeTopVideos,
  toggleAllVisibleSelection,
  type VideoCopyFormat,
} from "../domain";
import { copyFormattedVideos, getVideoCopyFormatLabel, t } from "../shared";
import {
  createBellIcon,
  createCopyIcon,
  createLinkIcon,
  createRefreshIcon,
} from "../ui";
import {
  createEmptyState,
  createLoadMoreButton,
  createSectionHeading,
  PAGE_SIZE,
  type PopupContext,
} from "./state";

function getPopupCollectorPageLabel(pageKind: CollectorPageKind): string {
  switch (pageKind) {
    case "results":
      return t("collectorPageResultsWithPath");
    case "channel_videos":
      return t("collectorPageChannelVideosWithPath");
    case "playlist":
      return t("collectorPagePlaylistWithPath");
    case "unsupported":
      return t("collectorPageUnsupportedPopup");
  }
}

async function copyPopupVideoList(
  ctx: PopupContext,
  videos: readonly Pick<CollectedVideoItem, "videoId" | "title" | "url">[],
  successLabel: string,
): Promise<void> {
  const { uiState, toast, copyText, actions } = ctx;
  const result = await copyFormattedVideos({
    videos,
    format: uiState.collectorFormat,
    copyText,
  });
  if (!result.ok) {
    if (result.reason === "empty") {
      toast.show(t("collectorNoVideos"), 3000);
    } else {
      actions.showStatus(t("commonClipboardCopyFailed"), "error");
    }
    return;
  }
  toast.show(
    t("popupCopiedVideosToast", [
      successLabel,
      result.count,
      getVideoCopyFormatLabel(uiState.collectorFormat),
    ]),
    3000,
  );
}

function createCopyFormatGroup(ctx: PopupContext): HTMLDivElement {
  const { doc, uiState, actions } = ctx;
  const formatGroup = doc.createElement("div");
  formatGroup.className = "ts-format-group";
  formatGroup.setAttribute("role", "radiogroup");
  formatGroup.setAttribute("aria-label", t("popupFormatGroupAria"));

  const formatSpecs: Array<{ value: VideoCopyFormat; label: string }> = [
    { value: "url", label: t("collectorFormatUrlCompact") },
    { value: "title", label: t("collectorFormatTitleCompact") },
    { value: "markdown", label: t("collectorFormatMarkdown") },
  ];
  for (const spec of formatSpecs) {
    const btn = doc.createElement("button");
    btn.type = "button";
    btn.className = "ts-format-btn";
    btn.setAttribute(
      "aria-pressed",
      uiState.collectorFormat === spec.value ? "true" : "false",
    );
    btn.textContent = spec.label;
    btn.addEventListener("click", () => {
      uiState.collectorFormat = spec.value;
      actions.renderBody();
    });
    formatGroup.appendChild(btn);
  }
  return formatGroup;
}

function renderTodayKstView(ctx: PopupContext, container: HTMLElement): void {
  const { doc, uiState, toast, openTab, now, actions } = ctx;
  const state = uiState.state;
  const summary = uiState.todaySummary;
  const kstDate = summary?.kstDate || getKstDateKey(now()) || "";
  const sortedCategories = state ? getSortedCategories(state) : [];

  const card = doc.createElement("div");
  card.className = "ts-card ts-collector-card";

  const header = doc.createElement("div");
  header.className = "ts-card-header";

  const titleWrap = doc.createElement("div");
  titleWrap.className = "ts-row";
  const title = doc.createElement("h2");
  title.className = "ts-card-title";
  title.textContent = t("popupSubtabTodayKst");
  titleWrap.append(createBellIcon(15, true), title);

  const refreshBtn = doc.createElement("button");
  refreshBtn.type = "button";
  refreshBtn.className = "ts-btn ts-btn-sm";
  refreshBtn.disabled = uiState.todayLoading;
  refreshBtn.append(
    createRefreshIcon(13),
    doc.createTextNode(
      uiState.todayLoading
        ? t("popupTodayRefreshLoading")
        : t("popupTodayRefresh"),
    ),
  );
  refreshBtn.addEventListener("click", () => {
    void actions.refreshTodayRss(true);
  });

  header.append(titleWrap, refreshBtn);
  card.appendChild(header);

  const metaParts = [`${kstDate} KST`];
  if (summary) {
    metaParts.push(
      t("popupTodayTrackedCount", summary.trackedChannelIds.length),
    );
    if (summary.fetchedAt) {
      const fetchedTime = formatKstTime(summary.fetchedAt);
      if (fetchedTime) {
        metaParts.push(t("popupTodayFetchedAt", fetchedTime));
      }
    }
    if (summary.failedChannelCount > 0) {
      metaParts.push(t("popupTodayFailedCount", summary.failedChannelCount));
    }
  }
  const metaEl = doc.createElement("p");
  metaEl.className = "ts-meta";
  metaEl.textContent = metaParts.join(" · ");
  card.appendChild(metaEl);

  const scopeRow = doc.createElement("div");
  scopeRow.className = "ts-chip-row";

  const scopeSpecs: Array<{
    kind: KstTodayFilterScope["kind"];
    label: string;
  }> = [
    { kind: "favorites", label: t("popupTodayScopeFavorites") },
    { kind: "tracked_categories", label: t("popupTodayScopeTrackedCats") },
    { kind: "category", label: t("popupTodayScopeSingleCat") },
  ];

  for (const spec of scopeSpecs) {
    const chip = doc.createElement("button");
    chip.type = "button";
    chip.className = "ts-chip-btn";
    chip.setAttribute(
      "aria-pressed",
      uiState.todayScopeKind === spec.kind ? "true" : "false",
    );
    chip.textContent = spec.label;
    chip.addEventListener("click", () => {
      uiState.todayScopeKind = spec.kind;
      actions.renderBody();
    });
    scopeRow.appendChild(chip);
  }
  card.appendChild(scopeRow);

  if (uiState.todayScopeKind === "category") {
    if (sortedCategories.length === 0) {
      const emptyCatNote = doc.createElement("p");
      emptyCatNote.className = "ts-meta";
      emptyCatNote.textContent = t("popupTodayNoCategories");
      card.appendChild(emptyCatNote);
    } else {
      const catSelect = doc.createElement("select");
      catSelect.className = "ts-select";
      catSelect.setAttribute("aria-label", t("popupTodayCatSelectAria"));
      for (const cat of sortedCategories) {
        const opt = doc.createElement("option");
        opt.value = cat.id;
        opt.textContent = cat.trackRssToday ? `🔔 ${cat.name}` : cat.name;
        opt.selected = cat.id === uiState.todaySelectedCategoryId;
        catSelect.appendChild(opt);
      }
      catSelect.addEventListener("change", () => {
        uiState.todaySelectedCategoryId = catSelect.value;
        actions.renderBody();
      });
      card.appendChild(catSelect);

      const selectedCat = sortedCategories.find(
        (cat) => cat.id === uiState.todaySelectedCategoryId,
      );
      if (selectedCat && !selectedCat.trackRssToday) {
        const prompt = doc.createElement("div");
        prompt.className = "ts-today-inline-prompt";

        const promptText = doc.createElement("span");
        promptText.className = "ts-meta";
        promptText.textContent = t(
          "popupTodayUntrackedPrompt",
          selectedCat.name,
        );

        const enableTrackBtn = doc.createElement("button");
        enableTrackBtn.type = "button";
        enableTrackBtn.className = "ts-btn ts-btn-sm";
        enableTrackBtn.textContent = t("popupTodayEnableTrackBtn");
        enableTrackBtn.addEventListener("click", () => {
          void actions
            .handleUpdateCategory({
              categoryId: selectedCat.id,
              trackRssToday: true,
            })
            .then((ok) => {
              if (ok) {
                toast.show(t("popupRssTrackToggledOn", selectedCat.name), 2500);
                void actions.refreshTodayRss(false);
              }
            });
        });

        prompt.append(promptText, enableTrackBtn);
        card.appendChild(prompt);
      }
    }
  }

  const filterRow = doc.createElement("div");
  filterRow.className = "ts-chip-row";

  const shortsChip = doc.createElement("button");
  shortsChip.type = "button";
  shortsChip.className = "ts-chip-btn";
  shortsChip.setAttribute(
    "aria-pressed",
    uiState.todayExcludeShorts ? "true" : "false",
  );
  shortsChip.textContent = t("collectorFilterShorts");
  shortsChip.addEventListener("click", () => {
    uiState.todayExcludeShorts = !uiState.todayExcludeShorts;
    void actions.refreshTodayRss(false);
  });
  filterRow.appendChild(shortsChip);
  card.appendChild(filterRow);

  card.appendChild(createCopyFormatGroup(ctx));

  if (uiState.todayError) {
    const errMsg = doc.createElement("p");
    errMsg.className = "ts-meta";
    errMsg.textContent = uiState.todayError;
    card.appendChild(errMsg);
    container.appendChild(card);
    return;
  }

  if (!state || (!summary && uiState.todayLoading)) {
    const loadingMsg = doc.createElement("p");
    loadingMsg.className = "ts-meta";
    loadingMsg.textContent = t("popupTodayFetchingRss");
    card.appendChild(loadingMsg);
    container.appendChild(card);
    return;
  }

  const scope: KstTodayFilterScope =
    uiState.todayScopeKind === "category"
      ? { kind: "category", categoryId: uiState.todaySelectedCategoryId }
      : { kind: uiState.todayScopeKind };

  const filteredVideos: KstTodayVideoItem[] = summary
    ? filterKstTodayVideos(summary.videos, state, scope, {
        keyword: uiState.collectorKeyword,
      })
    : [];

  const copyBtn = doc.createElement("button");
  copyBtn.type = "button";
  copyBtn.className = "ts-btn ts-btn-primary ts-btn-full";
  copyBtn.disabled = filteredVideos.length === 0;
  copyBtn.append(
    createCopyIcon(13),
    doc.createTextNode(
      filteredVideos.length > NOTEBOOKLM_CHUNK_SIZE
        ? t("popupTodayCopyTopBtn", NOTEBOOKLM_CHUNK_SIZE)
        : t("popupTodayCopyCountBtn", filteredVideos.length),
    ),
  );
  copyBtn.addEventListener("click", () => {
    void copyPopupVideoList(
      ctx,
      takeTopVideos(filteredVideos, NOTEBOOKLM_CHUNK_SIZE),
      t("popupTodayCopySuccessLabel"),
    );
  });
  card.appendChild(copyBtn);

  if (filteredVideos.length > NOTEBOOKLM_CHUNK_SIZE) {
    const chunkRow = doc.createElement("div");
    chunkRow.className = "ts-preset-grid";
    for (const chunk of splitVideoChunks(
      filteredVideos,
      NOTEBOOKLM_CHUNK_SIZE,
    )) {
      const chunkBtn = doc.createElement("button");
      chunkBtn.type = "button";
      chunkBtn.className = "ts-btn ts-btn-sm";
      chunkBtn.append(
        createCopyIcon(13),
        doc.createTextNode(t("popupChunkCopySuffix", chunk.label)),
      );
      chunkBtn.addEventListener("click", () => {
        void copyPopupVideoList(
          ctx,
          chunk.items,
          t("popupTodayCopySuccessLabel"),
        );
      });
      chunkRow.appendChild(chunkBtn);
    }
    card.appendChild(chunkRow);
  }

  container.appendChild(card);

  const trackedIds = getTrackedRssChannelIds(state);
  const hasFavorites = state.channels.some((ch) => ch.favorite);
  const hasTrackedCats = state.categories.some((cat) => cat.trackRssToday);

  if (filteredVideos.length === 0) {
    let emptyText = t("popupTodayEmptyDefault");
    if (trackedIds.length === 0) {
      emptyText = t("popupTodayEmptyNoTracked");
    } else if (uiState.todayScopeKind === "favorites" && !hasFavorites) {
      emptyText = t("popupTodayEmptyNoFavs");
    } else if (
      uiState.todayScopeKind === "tracked_categories" &&
      !hasTrackedCats
    ) {
      emptyText = t("popupTodayEmptyNoTrackedCats");
    } else if (uiState.collectorKeyword.trim().length > 0) {
      emptyText = t("popupTodayEmptyKeyword");
    }
    container.appendChild(createEmptyState(doc, emptyText));
    return;
  }

  container.appendChild(
    createSectionHeading(
      doc,
      t("popupTodayVideosHeading", filteredVideos.length),
    ),
  );

  const channelById = new Map(state.channels.map((ch) => [ch.id, ch]));
  const videoList = doc.createElement("div");
  videoList.className = "ts-video-list";

  for (const video of filteredVideos) {
    const row = doc.createElement("div");
    row.className = "ts-today-video-item";

    const openBtn = doc.createElement("button");
    openBtn.type = "button";
    openBtn.className = "ts-today-video-link";
    openBtn.title = video.title || video.url;
    openBtn.addEventListener("click", () => {
      void openTab(video.url);
    });

    const titleEl = doc.createElement("div");
    titleEl.className = "ts-video-title";
    titleEl.textContent = video.title || video.videoId;

    const metaRow = doc.createElement("div");
    metaRow.className = "ts-video-meta";
    const timeLabel = formatKstTime(video.publishedAt);
    const metaText = doc.createElement("span");
    metaText.textContent = timeLabel
      ? `${video.channelName} · ${timeLabel}`
      : video.channelName;
    metaRow.appendChild(metaText);

    if (video.isShort) {
      const tags = doc.createElement("span");
      tags.className = "ts-video-tags";
      const tag = doc.createElement("span");
      tag.className = "ts-video-tag";
      tag.textContent = t("popupTagShorts");
      tags.appendChild(tag);
      metaRow.appendChild(tags);
    }

    openBtn.append(titleEl, metaRow);
    row.appendChild(openBtn);

    const channelRecord = channelById.get(video.channelId);
    if (channelRecord) {
      const rssBtn = doc.createElement("button");
      rssBtn.type = "button";
      rssBtn.className = "ts-rss-copy-btn";
      rssBtn.textContent = t("popupRssButtonLabel");
      rssBtn.title = t("popupRssLatestCopyTitle", channelRecord.name);
      rssBtn.setAttribute(
        "aria-label",
        t("popupRssLatestCopyTitle", channelRecord.name),
      );
      rssBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        void actions.copySingleChannelRss(channelRecord);
      });
      row.appendChild(rssBtn);
    }

    videoList.appendChild(row);
  }

  container.appendChild(videoList);
}

/**
 * Renders the Link Collector tab (Current Page collector subview + Today KST RSS subview).
 */
export function renderLinkCollectorTab(
  ctx: PopupContext,
  container: HTMLElement,
): void {
  const { doc, uiState, actions } = ctx;
  const subTabs = doc.createElement("div");
  subTabs.className = "ts-subtabs";
  subTabs.setAttribute("role", "tablist");
  subTabs.setAttribute("aria-label", t("popupLinkViewAria"));

  const pageSubBtn = doc.createElement("button");
  pageSubBtn.type = "button";
  pageSubBtn.className = "ts-subtab-btn";
  pageSubBtn.setAttribute("role", "tab");
  pageSubBtn.setAttribute(
    "aria-selected",
    uiState.linkSubView === "page" ? "true" : "false",
  );
  pageSubBtn.textContent = t("popupSubtabCurrentPage");
  pageSubBtn.addEventListener("click", () => {
    uiState.linkSubView = "page";
    void actions.refreshCollectorSnapshot();
    actions.renderBody();
  });

  const todaySubBtn = doc.createElement("button");
  todaySubBtn.type = "button";
  todaySubBtn.className = "ts-subtab-btn";
  todaySubBtn.setAttribute("role", "tab");
  todaySubBtn.setAttribute(
    "aria-selected",
    uiState.linkSubView === "today" ? "true" : "false",
  );
  todaySubBtn.appendChild(doc.createTextNode(t("popupSubtabTodayKst")));

  const totalTodayCount = uiState.todaySummary?.videos.length ?? 0;
  if (totalTodayCount > 0) {
    const countBadge = doc.createElement("span");
    countBadge.className = "ts-subtab-count";
    countBadge.textContent = String(totalTodayCount);
    todaySubBtn.appendChild(countBadge);
  }

  todaySubBtn.addEventListener("click", () => {
    uiState.linkSubView = "today";
    if (!uiState.todaySummary && !uiState.todayLoading) {
      void actions.refreshTodayRss(false);
    }
    actions.renderBody();
  });

  subTabs.append(pageSubBtn, todaySubBtn);
  container.appendChild(subTabs);

  if (uiState.linkSubView === "today") {
    renderTodayKstView(ctx, container);
    return;
  }

  const snapshot = uiState.collectorSnapshot;
  const pageKind = snapshot?.pageKind ?? "unsupported";

  const statusCard = doc.createElement("div");
  statusCard.className = "ts-card ts-collector-card";

  const statusHeader = doc.createElement("div");
  statusHeader.className = "ts-card-header";

  const titleWrap = doc.createElement("div");
  titleWrap.className = "ts-row";
  const title = doc.createElement("h2");
  title.className = "ts-card-title";
  title.textContent = getPopupCollectorPageLabel(pageKind);
  titleWrap.append(createLinkIcon(15), title);

  const detectBtn = doc.createElement("button");
  detectBtn.type = "button";
  detectBtn.className = "ts-btn ts-btn-sm";
  detectBtn.disabled = uiState.collectorLoading;
  detectBtn.append(
    createRefreshIcon(13),
    doc.createTextNode(t("popupPageDetect")),
  );
  detectBtn.addEventListener("click", () => {
    void actions.refreshCollectorSnapshot();
  });

  statusHeader.append(titleWrap, detectBtn);
  statusCard.appendChild(statusHeader);

  if (uiState.collectorLoading) {
    const loadingMsg = doc.createElement("p");
    loadingMsg.className = "ts-meta";
    loadingMsg.textContent = t("popupPageReading");
    statusCard.appendChild(loadingMsg);
    container.appendChild(statusCard);
    return;
  }

  if (uiState.collectorError) {
    const errMsg = doc.createElement("p");
    errMsg.className = "ts-meta";
    errMsg.textContent = uiState.collectorError;
    statusCard.appendChild(errMsg);
    container.appendChild(statusCard);
    return;
  }

  if (!snapshot || snapshot.pageKind === "unsupported") {
    const guide = doc.createElement("p");
    guide.className = "ts-meta";
    guide.textContent = t("popupPageUnsupportedGuide");
    statusCard.appendChild(guide);
    container.appendChild(statusCard);
    return;
  }

  const filtered = filterCollectedVideos(snapshot.videos, {
    excludeShorts: uiState.collectorExcludeShorts,
    excludeAds: uiState.collectorExcludeAds,
    excludeLive: uiState.collectorExcludeLive,
    keyword: uiState.collectorKeyword,
  });
  const selectedFiltered = filtered.filter((video) =>
    uiState.collectorSelectedIds.has(video.videoId),
  );

  const summaryRow = doc.createElement("div");
  summaryRow.className = "ts-row";
  const summaryText = doc.createElement("span");
  summaryText.className = "ts-meta";
  summaryText.textContent = t("popupPageSummary", [
    snapshot.videos.length,
    filtered.length,
  ]);
  summaryRow.appendChild(summaryText);

  if (snapshot.isAutoLoading) {
    const loadingTag = doc.createElement("span");
    loadingTag.className = "ts-membership-badge";
    loadingTag.textContent = t("popupPageAutoLoading");
    summaryRow.appendChild(loadingTag);
  }
  statusCard.appendChild(summaryRow);

  const filterRow = doc.createElement("div");
  filterRow.className = "ts-chip-row";

  const filterSpecs: Array<{
    label: string;
    active: boolean;
    onToggle: () => void;
  }> = [
    {
      label: t("collectorFilterShorts"),
      active: uiState.collectorExcludeShorts,
      onToggle: () => {
        uiState.collectorExcludeShorts = !uiState.collectorExcludeShorts;
        uiState.collectorListLimit = PAGE_SIZE;
        actions.renderBody();
      },
    },
    {
      label: t("collectorFilterAds"),
      active: uiState.collectorExcludeAds,
      onToggle: () => {
        uiState.collectorExcludeAds = !uiState.collectorExcludeAds;
        uiState.collectorListLimit = PAGE_SIZE;
        actions.renderBody();
      },
    },
    {
      label: t("collectorFilterLive"),
      active: uiState.collectorExcludeLive,
      onToggle: () => {
        uiState.collectorExcludeLive = !uiState.collectorExcludeLive;
        uiState.collectorListLimit = PAGE_SIZE;
        actions.renderBody();
      },
    },
  ];

  for (const spec of filterSpecs) {
    const chip = doc.createElement("button");
    chip.type = "button";
    chip.className = "ts-chip-btn";
    chip.setAttribute("aria-pressed", spec.active ? "true" : "false");
    chip.textContent = spec.label;
    chip.addEventListener("click", spec.onToggle);
    filterRow.appendChild(chip);
  }
  statusCard.appendChild(filterRow);

  statusCard.appendChild(createCopyFormatGroup(ctx));

  const presetGrid = doc.createElement("div");
  presetGrid.className = "ts-preset-grid";
  const noVideos = filtered.length === 0;

  if (selectedFiltered.length > 0) {
    const selectedCopyBtn = doc.createElement("button");
    selectedCopyBtn.type = "button";
    selectedCopyBtn.className = "ts-btn ts-btn-primary ts-btn-sm";
    selectedCopyBtn.append(
      createCopyIcon(13),
      doc.createTextNode(
        t("collectorCopySelectedBtn", selectedFiltered.length),
      ),
    );
    selectedCopyBtn.addEventListener("click", () => {
      void copyPopupVideoList(
        ctx,
        selectedFiltered,
        t("popupPageCopySuccessLabel"),
      );
    });
    presetGrid.appendChild(selectedCopyBtn);
  }

  const top10Btn = doc.createElement("button");
  top10Btn.type = "button";
  top10Btn.className = "ts-btn ts-btn-sm";
  top10Btn.disabled = noVideos;
  top10Btn.textContent = t("popupPageTop10");
  top10Btn.addEventListener("click", () => {
    void copyPopupVideoList(
      ctx,
      takeTopVideos(filtered, 10),
      t("popupPageCopySuccessLabel"),
    );
  });

  const top20Btn = doc.createElement("button");
  top20Btn.type = "button";
  top20Btn.className = "ts-btn ts-btn-sm";
  top20Btn.disabled = noVideos;
  top20Btn.textContent = t("popupPageTop20");
  top20Btn.addEventListener("click", () => {
    void copyPopupVideoList(
      ctx,
      takeTopVideos(filtered, 20),
      t("popupPageCopySuccessLabel"),
    );
  });

  presetGrid.append(top10Btn, top20Btn);

  const chunks = splitVideoChunks(filtered, NOTEBOOKLM_CHUNK_SIZE);
  if (chunks.length === 0) {
    const emptyChunkBtn = doc.createElement("button");
    emptyChunkBtn.type = "button";
    emptyChunkBtn.className = "ts-btn ts-btn-sm";
    emptyChunkBtn.disabled = true;
    emptyChunkBtn.textContent = t("popupPageEmptyChunk");
    presetGrid.appendChild(emptyChunkBtn);
  } else {
    for (const chunk of chunks) {
      const chunkBtn = doc.createElement("button");
      chunkBtn.type = "button";
      chunkBtn.className =
        chunk.index === 0
          ? "ts-btn ts-btn-primary ts-btn-sm"
          : "ts-btn ts-btn-sm";
      chunkBtn.append(
        createCopyIcon(13),
        doc.createTextNode(t("popupChunkCopySuffix", chunk.label)),
      );
      chunkBtn.addEventListener("click", () => {
        void copyPopupVideoList(
          ctx,
          chunk.items,
          t("popupPageCopySuccessLabel"),
        );
      });
      presetGrid.appendChild(chunkBtn);
    }
  }

  statusCard.appendChild(presetGrid);
  container.appendChild(statusCard);

  if (filtered.length === 0) {
    container.appendChild(createEmptyState(doc, t("popupPageNoMatch")));
    return;
  }

  const visibleVideos = filtered.slice(0, uiState.collectorListLimit);
  const visibleVideoIds = visibleVideos.map((v) => v.videoId);
  const allVisibleSelected = areAllIdsSelected(
    uiState.collectorSelectedIds,
    visibleVideoIds,
  );

  const listToolbar = doc.createElement("div");
  listToolbar.className = "ts-row-between";

  const listHeading = doc.createElement("span");
  listHeading.className = "ts-section-heading";
  listHeading.textContent = t("popupPageVideoListHeading", filtered.length);

  const toggleAllBtn = doc.createElement("button");
  toggleAllBtn.type = "button";
  toggleAllBtn.className = "ts-btn ts-btn-sm";
  toggleAllBtn.textContent = allVisibleSelected
    ? t("commonClearSelection")
    : t("commonSelectAllVisible");
  toggleAllBtn.addEventListener("click", () => {
    toggleAllVisibleSelection(uiState.collectorSelectedIds, visibleVideoIds);
    actions.renderBody();
  });

  listToolbar.append(listHeading, toggleAllBtn);
  container.appendChild(listToolbar);

  const videoList = doc.createElement("div");
  videoList.className = "ts-video-list";

  for (const video of visibleVideos) {
    const label = doc.createElement("label");
    label.className = "ts-video-item";

    const checkbox = doc.createElement("input");
    checkbox.type = "checkbox";
    checkbox.className = "ts-row-checkbox";
    checkbox.checked = uiState.collectorSelectedIds.has(video.videoId);
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) {
        uiState.collectorSelectedIds.add(video.videoId);
      } else {
        uiState.collectorSelectedIds.delete(video.videoId);
      }
      actions.renderBody();
    });

    const info = doc.createElement("div");
    info.className = "ts-video-info";

    const titleEl = doc.createElement("div");
    titleEl.className = "ts-video-title";
    titleEl.textContent = video.title || video.videoId;
    titleEl.title = video.title || video.url;

    const metaRow = doc.createElement("div");
    metaRow.className = "ts-video-meta";
    const metaText = doc.createElement("span");
    metaText.textContent = video.channelName
      ? `${video.channelName} · watch?v=${video.videoId}`
      : `watch?v=${video.videoId}`;
    metaRow.appendChild(metaText);

    if (video.isShort || video.isAd || video.isLive) {
      const tags = doc.createElement("span");
      tags.className = "ts-video-tags";
      if (video.isShort) {
        const tag = doc.createElement("span");
        tag.className = "ts-video-tag";
        tag.textContent = t("popupTagShorts");
        tags.appendChild(tag);
      }
      if (video.isLive) {
        const tag = doc.createElement("span");
        tag.className = "ts-video-tag";
        tag.textContent = t("popupTagLive");
        tags.appendChild(tag);
      }
      if (video.isAd) {
        const tag = doc.createElement("span");
        tag.className = "ts-video-tag";
        tag.textContent = t("popupTagAd");
        tags.appendChild(tag);
      }
      metaRow.appendChild(tags);
    }

    info.append(titleEl, metaRow);
    label.append(checkbox, info);
    videoList.appendChild(label);
  }

  container.appendChild(videoList);

  if (filtered.length > uiState.collectorListLimit) {
    container.appendChild(
      createLoadMoreButton(
        doc,
        filtered.length - uiState.collectorListLimit,
        () => {
          uiState.collectorListLimit += PAGE_SIZE;
          actions.renderBody();
        },
      ),
    );
  }
}
