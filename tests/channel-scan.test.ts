import { describe, expect, it } from "vitest";
import {
  extractChannelFromRendererData,
  extractChannelsFromYtInitialData,
  extractHandleFromUrl,
  isChannelsFeedInitialData,
  mergeScannedChannels,
} from "../src/domain/channel-scan";

describe("channel-scan", () => {
  it("extracts UC channel IDs, handles, URLs, and avatars from ytInitialData channelRenderer nodes", () => {
    const payload = {
      contents: {
        twoColumnBrowseResultsRenderer: {
          tabs: [
            {
              tabRenderer: {
                content: {
                  sectionListRenderer: {
                    contents: [
                      {
                        itemSectionRenderer: {
                          contents: [
                            {
                              shelfRenderer: {
                                content: {
                                  expandedShelfContentsRenderer: {
                                    items: [
                                      {
                                        channelRenderer: {
                                          channelId: "UCUpJs89fSBXNolQGOYKn0YQ",
                                          title: {
                                            simpleText:
                                              "노마드 코더 Nomad Coders",
                                          },
                                          navigationEndpoint: {
                                            browseEndpoint: {
                                              browseId:
                                                "UCUpJs89fSBXNolQGOYKn0YQ",
                                              canonicalBaseUrl: "/@nomadcoders",
                                            },
                                          },
                                          thumbnail: {
                                            thumbnails: [
                                              {
                                                url: "//yt3.googleusercontent.com/small.jpg",
                                                width: 88,
                                              },
                                              {
                                                url: "//yt3.googleusercontent.com/large.jpg",
                                                width: 176,
                                              },
                                            ],
                                          },
                                        },
                                      },
                                      {
                                        channelRenderer: {
                                          title: {
                                            runs: [{ text: "개발바닥" }],
                                          },
                                          navigationEndpoint: {
                                            browseEndpoint: {
                                              browseId: "UC_dev_channel_999",
                                            },
                                          },
                                          subscriberCountText: {
                                            simpleText: "@devbadak",
                                          },
                                          thumbnail: {
                                            thumbnails: [
                                              {
                                                url: "https://yt3.googleusercontent.com/dev.jpg",
                                              },
                                            ],
                                          },
                                        },
                                      },
                                    ],
                                  },
                                },
                              },
                            },
                          ],
                        },
                      },
                    ],
                  },
                },
              },
            },
          ],
        },
      },
    };

    const channels = extractChannelsFromYtInitialData(payload);

    expect(channels).toEqual([
      {
        id: "UCUpJs89fSBXNolQGOYKn0YQ",
        name: "노마드 코더 Nomad Coders",
        handle: "@nomadcoders",
        url: "https://www.youtube.com/@nomadcoders",
        avatarUrl: "https://yt3.googleusercontent.com/large.jpg",
      },
      {
        id: "UC_dev_channel_999",
        name: "개발바닥",
        handle: "@devbadak",
        url: "https://www.youtube.com/@devbadak",
        avatarUrl: "https://yt3.googleusercontent.com/dev.jpg",
      },
    ]);
  });

  it("ignores invalid channel IDs and merges scanned lists without losing non-empty metadata", () => {
    const fromYtData = [
      {
        id: "UC111111111111",
        name: "Alpha",
        handle: "@alpha",
        url: "https://www.youtube.com/@alpha",
        avatarUrl: "",
      },
    ];
    const fromDom = [
      {
        id: "UC111111111111",
        name: "Alpha",
        handle: "",
        url: "https://www.youtube.com/@alpha",
        avatarUrl: "https://yt3.googleusercontent.com/alpha.jpg",
      },
      {
        id: "UC222222222222",
        name: "Beta",
        handle: "@beta",
        url: "https://www.youtube.com/@beta",
        avatarUrl: "https://yt3.googleusercontent.com/beta.jpg",
      },
    ];

    const merged = mergeScannedChannels(fromYtData, fromDom);
    expect(merged).toEqual([
      {
        id: "UC111111111111",
        name: "Alpha",
        handle: "@alpha",
        url: "https://www.youtube.com/@alpha",
        avatarUrl: "https://yt3.googleusercontent.com/alpha.jpg",
      },
      {
        id: "UC222222222222",
        name: "Beta",
        handle: "@beta",
        url: "https://www.youtube.com/@beta",
        avatarUrl: "https://yt3.googleusercontent.com/beta.jpg",
      },
    ]);
  });

  it("handles gridChannelRenderer and circular references without infinite loops", () => {
    const payload: Record<string, unknown> = {
      items: [
        {
          gridChannelRenderer: {
            channelId: "UC_grid_001",
            title: { simpleText: "Grid Channel" },
            navigationEndpoint: {
              browseEndpoint: {
                browseId: "UC_grid_001",
                canonicalBaseUrl: "/@gridch",
              },
            },
          },
        },
      ],
    };
    payload.self = payload;

    const extracted = extractChannelsFromYtInitialData(payload);
    expect(extracted).toEqual([
      {
        id: "UC_grid_001",
        name: "Grid Channel",
        handle: "@gridch",
        url: "https://www.youtube.com/@gridch",
        avatarUrl: "",
      },
    ]);
  });

  it("extracts handles bounded by whitespace or punctuation and resolves Polymer renderer subscribeButton channelId", () => {
    expect(extractHandleFromUrl("@nomadcoders • 구독자 50만명")).toBe(
      "@nomadcoders",
    );
    expect(
      extractHandleFromUrl("https://www.youtube.com/@개발바닥/videos"),
    ).toBe("@개발바닥");
    expect(extractHandleFromUrl(" /@ai_lab?sub_confirmation=1 ")).toBe(
      "@ai_lab",
    );

    const polymerNode = {
      title: { simpleText: "Continuation Channel" },
      navigationEndpoint: {
        browseEndpoint: {
          canonicalBaseUrl: "/@cont_channel",
        },
      },
      subscribeButton: {
        subscribeButtonRenderer: {
          channelId: "UC_cont_001",
        },
      },
      thumbnail: {
        thumbnails: [{ url: "//yt3.googleusercontent.com/cont.jpg" }],
      },
    };

    expect(extractChannelFromRendererData(polymerNode)).toEqual({
      id: "UC_cont_001",
      name: "Continuation Channel",
      handle: "@cont_channel",
      url: "https://www.youtube.com/@cont_channel",
      avatarUrl: "https://yt3.googleusercontent.com/cont.jpg",
    });

    expect(
      isChannelsFeedInitialData({
        contents: {
          twoColumnBrowseResultsRenderer: {
            tabs: [
              {
                tabRenderer: {
                  endpoint: { browseEndpoint: { browseId: "FEchannels" } },
                },
              },
            ],
          },
        },
      }),
    ).toBe(true);

    expect(
      isChannelsFeedInitialData({
        contents: {
          twoColumnBrowseResultsRenderer: {
            tabs: [
              {
                tabRenderer: {
                  endpoint: { browseEndpoint: { browseId: "FEwhat_to_watch" } },
                },
              },
            ],
          },
        },
      }),
    ).toBe(false);
  });
});
