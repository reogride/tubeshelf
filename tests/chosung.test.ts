import { describe, expect, it } from "vitest";
import {
  buildChannelVideosUrl,
  type ChannelRecord,
  filterChannelsByQuery,
  getChosung,
  matchesSearchQuery,
} from "../src/domain";

function makeChannel(overrides: Partial<ChannelRecord> = {}): ChannelRecord {
  return {
    id: "UC_default_001",
    name: "노마드 코더",
    handle: "@nomadcoders",
    url: "https://www.youtube.com/@nomadcoders",
    avatarUrl: "",
    favorite: false,
    categoryIds: [],
    addedAt: "2026-03-01T00:00:00.000Z",
    updatedAt: "2026-03-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("chosung search utilities", () => {
  it("extracts Korean initial consonants and lowercases non-Hangul characters", () => {
    expect(getChosung("개발바닥")).toBe("ㄱㅂㅂㄷ");
    expect(getChosung("노마드 코더")).toBe("ㄴㅁㄷ ㅋㄷ");
    expect(getChosung("까치 쌍둥이")).toBe("ㄲㅊ ㅆㄷㅇ");
    expect(getChosung("AI 에이전트 2026")).toBe("ai ㅇㅇㅈㅌ 2026");
    expect(getChosung("Lofi Girl")).toBe("lofi girl");
  });

  it("matches full text, handles, and chosung queries case-insensitively", () => {
    expect(matchesSearchQuery("개발바닥", "ㄱㅂ")).toBe(true);
    expect(matchesSearchQuery("개발바닥", "개발")).toBe(true);
    expect(matchesSearchQuery("노마드 코더 Nomad Coders", "ㄴㅁ")).toBe(true);
    expect(matchesSearchQuery("노마드 코더 Nomad Coders", "nomad")).toBe(true);
    expect(matchesSearchQuery("Lofi Girl", "LOFI")).toBe(true);
    expect(matchesSearchQuery("안될과학", "ㅇㄷㄱㅎ")).toBe(true);
    expect(matchesSearchQuery("안될과학", "ㅅㅋ")).toBe(false);
    expect(matchesSearchQuery("안될과학", "   ")).toBe(true);
  });

  it("filters channels across both name and handle", () => {
    const channels: ChannelRecord[] = [
      makeChannel({
        id: "UC_001",
        name: "개발바닥",
        handle: "@devbadak",
      }),
      makeChannel({
        id: "UC_002",
        name: "노마드 코더",
        handle: "@nomadcoders",
      }),
      makeChannel({
        id: "UC_003",
        name: "안될과학",
        handle: "@unrealscience",
      }),
    ];

    expect(filterChannelsByQuery(channels, "ㄱㅂ").map((ch) => ch.id)).toEqual([
      "UC_001",
    ]);
    expect(filterChannelsByQuery(channels, "nomad").map((ch) => ch.id)).toEqual(
      ["UC_002"],
    );
    expect(
      filterChannelsByQuery(channels, "@unreal").map((ch) => ch.id),
    ).toEqual(["UC_003"]);
    expect(filterChannelsByQuery(channels, "").map((ch) => ch.id)).toEqual([
      "UC_001",
      "UC_002",
      "UC_003",
    ]);
  });

  it("builds canonical /videos URLs without duplicating /videos", () => {
    expect(
      buildChannelVideosUrl({
        id: "UC_001",
        handle: "@nomadcoders",
        url: "https://www.youtube.com/@nomadcoders",
      }),
    ).toBe("https://www.youtube.com/@nomadcoders/videos");

    expect(
      buildChannelVideosUrl({
        id: "UC_001",
        handle: "/@nomadcoders",
        url: "https://www.youtube.com/@nomadcoders",
      }),
    ).toBe("https://www.youtube.com/@nomadcoders/videos");

    expect(
      buildChannelVideosUrl({
        id: "UC_001",
        handle: "@nomadcoders",
        url: "https://www.youtube.com/@nomadcoders/videos",
      }),
    ).toBe("https://www.youtube.com/@nomadcoders/videos");

    expect(
      buildChannelVideosUrl({
        id: "UC_abc123",
        handle: "",
        url: "https://www.youtube.com/channel/UC_abc123",
      }),
    ).toBe("https://www.youtube.com/channel/UC_abc123/videos");

    expect(
      buildChannelVideosUrl({
        id: "UC_abc123",
        handle: "",
        url: "https://www.youtube.com/channel/UC_abc123/videos/",
      }),
    ).toBe("https://www.youtube.com/channel/UC_abc123/videos");

    expect(
      buildChannelVideosUrl({
        id: "UC_abc123",
        handle: "",
        url: "https://www.youtube.com/channel/UC_abc123/featured",
      }),
    ).toBe("https://www.youtube.com/channel/UC_abc123/videos");

    expect(
      buildChannelVideosUrl({
        id: "UC_fallback",
        handle: "",
        url: "",
      }),
    ).toBe("https://www.youtube.com/channel/UC_fallback/videos");
  });
});
