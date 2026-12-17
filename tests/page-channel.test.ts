import { describe, expect, it } from "vitest";
import {
  classifyYouTubePage,
  createCategory,
  createDefaultState,
  extractChannelFromBrowseData,
  extractChannelFromWatchData,
  findChannelByIdOrHandle,
  toggleChannelFavorite,
  upsertChannel,
} from "../src/domain";

describe("page-channel domain helpers", () => {
  it("classifies YouTube watch, channel, and other pathnames accurately", () => {
    expect(classifyYouTubePage("/watch")).toBe("watch");
    expect(classifyYouTubePage("/watch/")).toBe("watch");

    expect(classifyYouTubePage("/@codingapple")).toBe("channel");
    expect(classifyYouTubePage("/@codingapple/videos")).toBe("channel");
    expect(classifyYouTubePage("/@codingapple/streams")).toBe("channel");
    expect(classifyYouTubePage("/channel/UC_x5XG1OV2P6uZZ5FSM9Ttw")).toBe(
      "channel",
    );
    expect(
      classifyYouTubePage("/channel/UC_x5XG1OV2P6uZZ5FSM9Ttw/videos"),
    ).toBe("channel");
    expect(classifyYouTubePage("/c/SomeChannel/playlists")).toBe("channel");
    expect(classifyYouTubePage("/user/SomeUser")).toBe("channel");

    expect(classifyYouTubePage("/")).toBe("other");
    expect(classifyYouTubePage("/results")).toBe("other");
    expect(classifyYouTubePage("/feed/subscriptions")).toBe("other");
    expect(classifyYouTubePage("/feed/channels")).toBe("other");
    expect(classifyYouTubePage("/playlist")).toBe("other");
    expect(classifyYouTubePage("/shorts/abc123")).toBe("other");
    expect(classifyYouTubePage("/channel/invalid")).toBe("other");
  });

  it("extracts watch page channel from videoOwnerRenderer or videoDetails", () => {
    const watchData = {
      contents: {
        twoColumnWatchNextResults: {
          results: {
            results: {
              contents: [
                {
                  videoSecondaryInfoRenderer: {
                    owner: {
                      videoOwnerRenderer: {
                        title: { runs: [{ text: "코딩애플" }] },
                        thumbnail: {
                          thumbnails: [
                            {
                              url: "//yt3.ggpht.com/s48-c-k-c0x00ffffff-no-rj",
                            },
                          ],
                        },
                        navigationEndpoint: {
                          browseEndpoint: {
                            browseId: "UCSLrpBAg-auG6k5W8J2-3QA",
                            canonicalBaseUrl: "/@codingapple",
                          },
                        },
                      },
                    },
                  },
                },
              ],
            },
          },
        },
      },
    };

    expect(extractChannelFromWatchData(watchData)).toEqual({
      id: "UCSLrpBAg-auG6k5W8J2-3QA",
      name: "코딩애플",
      handle: "@codingapple",
      url: "https://www.youtube.com/@codingapple",
      avatarUrl: "https://yt3.ggpht.com/s48-c-k-c0x00ffffff-no-rj",
    });

    expect(
      extractChannelFromWatchData({
        videoDetails: {
          channelId: "UC_fallback_001",
          author: "Fallback Author",
        },
      }),
    ).toEqual({
      id: "UC_fallback_001",
      name: "Fallback Author",
      handle: "",
      url: "https://www.youtube.com/channel/UC_fallback_001",
      avatarUrl: "",
    });

    expect(extractChannelFromWatchData({})).toBeNull();
  });

  it("extracts channel browse metadata across classic and pageHeaderViewModel payloads", () => {
    const classicData = {
      metadata: {
        channelMetadataRenderer: {
          externalId: "UC_classic_01",
          title: "Classic Channel",
          vanityChannelUrl: "http://www.youtube.com/@classic",
          avatar: {
            thumbnails: [{ url: "https://yt3.ggpht.com/classic.jpg" }],
          },
        },
      },
    };

    expect(extractChannelFromBrowseData(classicData)).toEqual({
      id: "UC_classic_01",
      name: "Classic Channel",
      handle: "@classic",
      url: "http://www.youtube.com/@classic",
      avatarUrl: "https://yt3.ggpht.com/classic.jpg",
    });

    const modernData = {
      header: {
        pageHeaderRenderer: {
          content: {
            pageHeaderViewModel: {
              title: {
                dynamicTextViewModel: { text: { content: "Modern Channel" } },
              },
              metadata: {
                contentMetadataViewModel: {
                  metadataRows: [
                    { metadataParts: [{ text: { content: "@modern_ch" } }] },
                  ],
                },
              },
              image: {
                decoratedAvatarViewModel: {
                  avatar: {
                    avatarViewModel: {
                      image: {
                        sources: [
                          { url: "https://yt3.ggpht.com/modern-small.jpg" },
                          { url: "https://yt3.ggpht.com/modern-large.jpg" },
                        ],
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      microformat: {
        microformatDataRenderer: {
          urlCanonical: "https://www.youtube.com/channel/UC_modern_99",
          title: "Modern Channel",
        },
      },
    };

    expect(extractChannelFromBrowseData(modernData)).toEqual({
      id: "UC_modern_99",
      name: "Modern Channel",
      handle: "@modern_ch",
      url: "https://www.youtube.com/@modern_ch",
      avatarUrl: "https://yt3.ggpht.com/modern-large.jpg",
    });
  });

  it("matches channels by ID, handle, or unique name and upserts cleanly", () => {
    let state = createDefaultState();
    const first = upsertChannel(
      state,
      {
        id: "UC_one_1",
        name: "Channel One",
        handle: "@one",
        url: "https://www.youtube.com/@one",
        avatarUrl: "",
      },
      "2026-03-01T00:00:00.000Z",
    );
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    state = first.value;

    const catRes = createCategory(state, { name: "Tech" });
    expect(catRes.ok).toBe(true);
    if (!catRes.ok) return;
    state = catRes.value;

    const favRes = toggleChannelFavorite(state, "UC_one_1");
    expect(favRes.ok).toBe(true);
    if (!favRes.ok) return;
    state = favRes.value;

    expect(findChannelByIdOrHandle(state.channels, { handle: "ONE" })?.id).toBe(
      "UC_one_1",
    );
    expect(
      findChannelByIdOrHandle(state.channels, { name: "channel one" })?.id,
    ).toBe("UC_one_1");

    // Upserting existing channel preserves favorite and updates avatar/updatedAt
    const updated = upsertChannel(
      state,
      {
        id: "UC_one_1",
        name: "Channel One Renamed",
        handle: "@one",
        url: "https://www.youtube.com/@one",
        avatarUrl: "https://yt3.ggpht.com/new.jpg",
      },
      "2026-03-02T00:00:00.000Z",
    );
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;

    const stored = updated.value.channels[0];
    expect(stored?.favorite).toBe(true);
    expect(stored?.name).toBe("Channel One Renamed");
    expect(stored?.avatarUrl).toBe("https://yt3.ggpht.com/new.jpg");
    expect(stored?.addedAt).toBe("2026-03-01T00:00:00.000Z");
    expect(stored?.updatedAt).toBe("2026-03-02T00:00:00.000Z");

    expect(
      upsertChannel(
        state,
        {
          id: "bad_id",
          name: "Invalid",
          handle: "",
          url: "",
          avatarUrl: "",
        },
        "2026-03-02T00:00:00.000Z",
      ),
    ).toEqual({
      ok: false,
      error: { code: "INVALID_CHANNEL_ID", message: "Invalid channel ID" },
    });
  });
});
