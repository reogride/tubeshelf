import { describe, expect, it } from "vitest";
import {
  buildChannelRssFeedUrl,
  filterRssEntries,
  parseYouTubeRssXml,
} from "../src/domain";

const SAMPLE_YOUTUBE_RSS = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
  <title>개발바닥</title>
  <entry>
    <id>yt:video:vidRegular01</id>
    <yt:videoId>vidRegular01</yt:videoId>
    <yt:channelId>UC_dev_001</yt:channelId>
    <title>React &amp; TypeScript &#39;Shortcuts&#39; Guide</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=vidRegular01"/>
    <author><name>개발바닥</name></author>
    <published>2026-12-07T02:00:00+00:00</published>
  </entry>
  <entry>
    <id>yt:video:vidShortUrl1</id>
    <yt:videoId>vidShortUrl1</yt:videoId>
    <yt:channelId>UC_dev_001</yt:channelId>
    <title>1분 요약 팁</title>
    <link rel="alternate" href="https://www.youtube.com/shorts/vidShortUrl1"/>
    <published>2026-12-07T01:00:00+00:00</published>
  </entry>
  <entry>
    <id>yt:video:vidShortTag1</id>
    <yt:videoId>vidShortTag1</yt:videoId>
    <title>빠른 단축키 #Shorts 모음</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=vidShortTag1"/>
    <published>2026-12-06T12:00:00+00:00</published>
  </entry>
  <entry>
    <id>yt:video:vidRegular01</id>
    <yt:videoId>vidRegular01</yt:videoId>
    <yt:channelId>UC_dev_001</yt:channelId>
    <title>Duplicate should be ignored</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=vidRegular01"/>
    <published>2026-12-05T12:00:00+00:00</published>
  </entry>
  <entry>
    <title>Malformed entry without videoId</title>
  </entry>
</feed>`;

describe("youtube rss parser", () => {
  it("builds canonical YouTube RSS feed URLs", () => {
    expect(buildChannelRssFeedUrl("UC_dev_001")).toBe(
      "https://www.youtube.com/feeds/videos.xml?channel_id=UC_dev_001",
    );
  });

  it("parses entries, decodes entities, detects Shorts without false positives, and deduplicates", () => {
    const entries = parseYouTubeRssXml(SAMPLE_YOUTUBE_RSS, "UC_fallback");

    expect(entries).toEqual([
      {
        videoId: "vidRegular01",
        channelId: "UC_dev_001",
        title: "React & TypeScript 'Shortcuts' Guide",
        url: "https://www.youtube.com/watch?v=vidRegular01",
        publishedAt: "2026-12-07T02:00:00+00:00",
        isShort: false,
      },
      {
        videoId: "vidShortUrl1",
        channelId: "UC_dev_001",
        title: "1분 요약 팁",
        url: "https://www.youtube.com/watch?v=vidShortUrl1",
        publishedAt: "2026-12-07T01:00:00+00:00",
        isShort: true,
      },
      {
        videoId: "vidShortTag1",
        channelId: "UC_fallback",
        title: "빠른 단축키 #Shorts 모음",
        url: "https://www.youtube.com/watch?v=vidShortTag1",
        publishedAt: "2026-12-06T12:00:00+00:00",
        isShort: true,
      },
    ]);

    expect(filterRssEntries(entries, { excludeShorts: true })).toEqual([
      entries[0],
    ]);
    expect(filterRssEntries(entries, { excludeShorts: false })).toEqual(
      entries,
    );
  });

  it("handles CDATA whitespace and out-of-range numeric XML entities safely", () => {
    const xml = `<feed>
      <entry>
        <yt:videoId>vidCdata01</yt:videoId>
        <yt:channelId>UC_cdata_1</yt:channelId>
        <title>
          <![CDATA[CDATA Title &#99999999; &#x41;]]>
        </title>
        <link rel="alternate" href="https://www.youtube.com/watch?v=vidCdata01"/>
        <published>2026-12-07T03:00:00+00:00</published>
      </entry>
    </feed>`;

    const entries = parseYouTubeRssXml(xml);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.title).toBe("CDATA Title &#99999999; A");
  });

  it("detects singular #short tag in title as a Short", () => {
    const xml = `<feed>
      <entry>
        <yt:videoId>vidShortSgl</yt:videoId>
        <yt:channelId>UC_short_1</yt:channelId>
        <title>1분 요약 #Short 테스트</title>
        <link rel="alternate" href="https://www.youtube.com/watch?v=vidShortSgl"/>
        <published>2026-12-07T03:00:00+00:00</published>
      </entry>
    </feed>`;

    const entries = parseYouTubeRssXml(xml);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.isShort).toBe(true);
  });
});
