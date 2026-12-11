import { describe, expect, it, vi } from "vitest";

import type { FeedFetchResult } from "@/lib/feeds/fetch";
import { parseFeed } from "@/lib/feeds/parse";
import { newItemTrigger } from "@/lib/integrations/feeds/triggers";
import { channelFeedUrl, playlistFeedUrl } from "@/lib/integrations/youtube/resolve";
import { newVideoTrigger } from "@/lib/integrations/youtube/triggers";
import type { JsonObject, TriggerEvent } from "@/lib/workflow/types";

import {
  FEED_WATERMARK_LIMIT,
  FEEDS_SCAN_CRON,
  FEEDS_SCAN_JOB,
  feedWatermarkKey,
  mergeSeen,
  scanFeeds,
  type FeedScanAutomation,
  type FeedWatermark,
  type FeedsScanDeps,
} from "./feeds-scan";

const UC = `UC${"a".repeat(22)}`;
const PL = `PL${"a".repeat(16)}`;
const NOW = new Date("2026-12-11T00:00:00.000Z");

const CHANNEL_URL = channelFeedUrl(UC);
const PLAYLIST_URL = playlistFeedUrl(PL);
const BLOG_URL = "https://blog.example.com/feed.xml";

type FeedSpec = {
  body?: string;
  notModified?: boolean;
  etag?: string | null;
  lastModified?: string | null;
  error?: Error;
};

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

type Entry = {
  id: string;
  title: string;
  url: string;
  summary?: string;
  published?: string;
};

function atomFeed(title: string, entries: Entry[]): string {
  const items = entries
    .map(
      (entry) => `<entry>
  <id>${escapeXml(entry.id)}</id>
  <title>${escapeXml(entry.title)}</title>
  <link rel="alternate" href="${escapeXml(entry.url)}"/>
  <published>${entry.published ?? "2026-12-10T00:00:00.000Z"}</published>
  <summary>${escapeXml(entry.summary ?? "")}</summary>
</entry>`,
    )
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>${escapeXml(title)}</title>
  ${items}
</feed>`;
}

function videoEntry(id: string, title: string, summary = ""): Entry {
  return {
    id: `yt:video:${id}`,
    title,
    url: `https://www.youtube.com/watch?v=${id}`,
    summary,
  };
}

function automation(
  id: string,
  triggerType: string,
  config: JsonObject,
  userId = "user-1",
): FeedScanAutomation {
  return {
    id,
    userId,
    triggerType,
    workflow: { version: 2, trigger: { type: triggerType, config }, steps: [] },
  };
}

type HarnessOptions = {
  automations?: FeedScanAutomation[];
  feeds?: Record<string, FeedSpec>;
  watermarks?: Array<{ userId: string; url: string; value: FeedWatermark }>;
  resolved?: Record<string, string>;
  resolveError?: Error;
};

function harness(options: HarnessOptions = {}) {
  const automations = options.automations ?? [];
  const feeds = options.feeds ?? {};
  const watermarks = new Map<string, FeedWatermark>();
  for (const watermark of options.watermarks ?? []) {
    watermarks.set(
      `${watermark.userId}:${feedWatermarkKey(watermark.url)}`,
      watermark.value,
    );
  }

  const fetchFeed = vi.fn(
    async (
      url: string,
      init?: { etag?: string | null; lastModified?: string | null },
    ): Promise<FeedFetchResult> => {
      void init;
      const spec = feeds[url];
      if (!spec) throw new Error(`unexpected feed URL ${url}`);
      if (spec.error) throw spec.error;
      return {
        url,
        status: spec.notModified ? 304 : 200,
        notModified: spec.notModified ?? false,
        body: spec.notModified ? null : (spec.body ?? ""),
        etag: spec.etag ?? null,
        lastModified: spec.lastModified ?? null,
        contentType: "application/atom+xml",
      };
    },
  );

  type EnqueueFn = (event: TriggerEvent) => Promise<void>;
  const enqueueEvent = vi.fn<EnqueueFn>(async () => {});
  const setWatermark = vi.fn(
    async (userId: string, key: string, value: FeedWatermark) => {
      watermarks.set(`${userId}:${key}`, value);
    },
  );
  const resolveChannelId = vi.fn(async (input: string) => {
    if (options.resolveError) throw options.resolveError;
    return options.resolved?.[input] ?? UC;
  });
  const warn = vi.fn();

  const deps: FeedsScanDeps = {
    loadAutomations: async () => automations,
    resolveChannelId,
    fetchFeed,
    parseFeed,
    getWatermark: async (userId, key) =>
      watermarks.get(`${userId}:${key}`) ?? null,
    setWatermark,
    enqueueEvent,
    now: () => NOW,
    logger: { warn },
  };

  return {
    deps,
    feeds,
    fetchFeed,
    enqueueEvent,
    setWatermark,
    resolveChannelId,
    watermarks,
    warn,
  };
}

function watermarkFor(
  h: ReturnType<typeof harness>,
  url: string,
  userId = "user-1",
): FeedWatermark | undefined {
  return h.watermarks.get(`${userId}:${feedWatermarkKey(url)}`);
}

describe("feeds-scan constants", () => {
  it("exposes a stable job name and 10-minute schedule", () => {
    expect(FEEDS_SCAN_JOB).toBe("feeds-scan");
    expect(FEEDS_SCAN_CRON).toBe("*/10 * * * *");
    expect(feedWatermarkKey("https://example.com/feed")).toMatch(
      /^feed:[0-9a-f]{40}$/,
    );
  });

  it("keeps only the newest 200 unique ids", () => {
    const previous = Array.from({ length: 205 }, (_, index) => `old-${index}`);
    const merged = mergeSeen(previous, ["new-1", "new-2"]);
    expect(merged).toHaveLength(FEED_WATERMARK_LIMIT);
    expect(merged.at(-1)).toBe("new-2");
    expect(merged).not.toContain("old-0");
  });
});

describe("scanFeeds", () => {
  it("records the first scan without firing, then fires only new items", async () => {
    const firstFeed = atomFeed("MarTech", [
      videoEntry("video-1", "First video"),
      videoEntry("video-2", "Second video"),
    ]);
    const h = harness({
      automations: [
        automation("auto-1", "youtube.new_video", { channel: "@mkbhd" }),
      ],
      feeds: { [CHANNEL_URL]: { body: firstFeed, etag: '"v1"' } },
    });

    const first = await scanFeeds(h.deps);
    expect(first).toEqual({ feeds: 1, dispatched: 0 });
    expect(h.enqueueEvent).not.toHaveBeenCalled();
    expect(h.resolveChannelId).toHaveBeenCalledWith("@mkbhd", "user-1");
    expect(watermarkFor(h, CHANNEL_URL)?.seen).toEqual([
      "yt:video:video-1",
      "yt:video:video-2",
    ]);

    const second = await scanFeeds(h.deps);
    expect(second.dispatched).toBe(0);
    expect(h.enqueueEvent).not.toHaveBeenCalled();

    h.feeds[CHANNEL_URL] = {
      body: atomFeed("MarTech", [
        videoEntry("video-3", "Brand new video", "A new phone & camera"),
        videoEntry("video-1", "First video"),
        videoEntry("video-2", "Second video"),
      ]),
      etag: '"v2"',
    };

    const third = await scanFeeds(h.deps);
    expect(third).toEqual({ feeds: 1, dispatched: 1 });
    expect(h.enqueueEvent).toHaveBeenCalledTimes(1);

    const event = h.enqueueEvent.mock.calls[0]![0] as TriggerEvent;
    expect(event).toMatchObject({
      userId: "user-1",
      triggerType: "youtube.new_video",
      eventId: "yt:video:video-3",
      occurredAt: "2026-12-10T00:00:00.000Z",
    });
    expect(event.ref).toMatchObject({
      id: "yt:video:video-3",
      title: "Brand new video",
      url: "https://www.youtube.com/watch?v=video-3",
      summary: "A new phone & camera",
      channelTitle: "MarTech",
      description: "A new phone & camera",
      videoId: "video-3",
      thumbnail: "",
    });
    expect(watermarkFor(h, CHANNEL_URL)?.etag).toBe('"v2"');
  });

  it("fetches a shared feed once and emits one event per user/trigger type", async () => {
    const h = harness({
      automations: [
        automation("auto-1", "youtube.new_video", { channel: "@mkbhd" }),
        automation("auto-2", "youtube.new_video", { channel: "@mkbhd" }),
        automation("auto-3", "feeds.new_item", { url: CHANNEL_URL }),
      ],
      feeds: {
        [CHANNEL_URL]: { body: atomFeed("MarTech", [videoEntry("v-old", "Old")]) },
      },
    });

    await scanFeeds(h.deps);
    expect(h.fetchFeed).toHaveBeenCalledTimes(1);

    h.feeds[CHANNEL_URL] = {
      body: atomFeed("MarTech", [
        videoEntry("v-new", "New video"),
        videoEntry("v-old", "Old"),
      ]),
    };

    const result = await scanFeeds(h.deps);

    expect(h.fetchFeed).toHaveBeenCalledTimes(2);
    expect(result.dispatched).toBe(2); // one youtube event + one feeds event
    const events = h.enqueueEvent.mock.calls.map(
      (call) => call[0] as TriggerEvent,
    );
    expect(events.map((event) => event.triggerType).sort()).toEqual([
      "feeds.new_item",
      "youtube.new_video",
    ]);
    expect(new Set(events.map((event) => event.eventId))).toEqual(
      new Set(["yt:video:v-new"]),
    );

    // Matches (dispatch-time prefilter) can use the fields in ref.
    const youtubeEvent = events.find(
      (event) => event.triggerType === "youtube.new_video",
    )!;
    expect(
      newVideoTrigger.matches?.(
        { channel: "@mkbhd", titleContains: ["NEW"] },
        youtubeEvent,
      ),
    ).toBe(true);
    expect(
      newVideoTrigger.matches?.(
        { channel: "@mkbhd", titleContains: ["pixel"] },
        youtubeEvent,
      ),
    ).toBe(false);

    const feedEvent = events.find((event) => event.triggerType === "feeds.new_item")!;
    expect(newItemTrigger.matches?.({ url: CHANNEL_URL, keywords: ["video"] }, feedEvent)).toBe(
      true,
    );
    expect(newItemTrigger.matches?.({ url: CHANNEL_URL, keywords: ["cooking"] }, feedEvent)).toBe(
      false,
    );
  });

  it("sends ETag/Last-Modified and treats 304 as a no-op", async () => {
    const h = harness({
      automations: [
        automation("auto-1", "feeds.new_item", { url: "r/india" }),
      ],
      feeds: {
        "https://www.reddit.com/r/india/.rss": { notModified: true },
      },
      watermarks: [
        {
          userId: "user-1",
          url: "https://www.reddit.com/r/india/.rss",
          value: {
            seen: ["t3_1"],
            etag: '"etag-1"',
            lastModified: "Wed, 10 Dec 2026 09:00:00 GMT",
            lastPolledAt: "2026-12-10T23:50:00.000Z",
          },
        },
      ],
    });

    const result = await scanFeeds(h.deps);

    expect(result.dispatched).toBe(0);
    expect(h.fetchFeed).toHaveBeenCalledWith(
      "https://www.reddit.com/r/india/.rss",
      {
        etag: '"etag-1"',
        lastModified: "Wed, 10 Dec 2026 09:00:00 GMT",
      },
    );
    expect(h.setWatermark).not.toHaveBeenCalled();
  });

  it("does not use conditional headers when a user has not scanned yet", async () => {
    const h = harness({
      automations: [
        automation("auto-1", "feeds.new_item", { url: BLOG_URL }),
        automation("auto-2", "feeds.new_item", { url: BLOG_URL }, "user-2"),
      ],
      feeds: {
        [BLOG_URL]: { body: atomFeed("Blog", [{ id: "p1", title: "One", url: "https://blog.example.com/1" }]) },
      },
      watermarks: [
        {
          userId: "user-1",
          url: BLOG_URL,
          value: { seen: ["p1"], etag: '"old"', lastModified: null, lastPolledAt: null },
        },
      ],
    });

    await scanFeeds(h.deps);

    expect(h.fetchFeed).toHaveBeenCalledWith(BLOG_URL, {
      etag: null,
      lastModified: null,
    });
    // Both users record the first scan; neither fires.
    expect(h.setWatermark).toHaveBeenCalledTimes(2);
    expect(h.enqueueEvent).not.toHaveBeenCalled();
  });

  it("resolves a playlist URL to the public playlist feed", async () => {
    const h = harness({
      automations: [
        automation("auto-1", "youtube.new_playlist_item", {
          playlist: `https://www.youtube.com/playlist?list=${PL}`,
        }),
      ],
      feeds: {
        [PLAYLIST_URL]: { body: atomFeed("Course", [videoEntry("p-old", "Old")]) },
      },
    });

    await scanFeeds(h.deps);
    expect(h.fetchFeed).toHaveBeenCalledWith(PLAYLIST_URL, {
      etag: null,
      lastModified: null,
    });
    expect(h.resolveChannelId).not.toHaveBeenCalled();

    h.feeds[PLAYLIST_URL] = {
      body: atomFeed("Course", [
        videoEntry("p-new", "New lesson"),
        videoEntry("p-old", "Old"),
      ]),
    };
    expect((await scanFeeds(h.deps)).dispatched).toBe(1);
  });

  it("keeps only 200 seen ids after the first scan", async () => {
    const entries = Array.from({ length: 205 }, (_, index) =>
      videoEntry(`v-${index}`, `Video ${index}`),
    );
    const h = harness({
      automations: [
        automation("auto-1", "youtube.new_video", { channel: "@many" }),
      ],
      feeds: { [CHANNEL_URL]: { body: atomFeed("Many", entries) } },
    });

    await scanFeeds(h.deps);

    const seen = watermarkFor(h, CHANNEL_URL)?.seen ?? [];
    expect(seen).toHaveLength(FEED_WATERMARK_LIMIT);
    expect(seen.at(-1)).toBe("yt:video:v-204");
    expect(h.enqueueEvent).not.toHaveBeenCalled();
  });

  it("continues when one feed fails or a channel cannot be resolved", async () => {
    const h = harness({
      automations: [
        automation("auto-1", "feeds.new_item", { url: BLOG_URL }),
        automation("auto-2", "youtube.new_video", { channel: "@broken" }),
        automation("auto-3", "youtube.new_video", { channel: "@mkbhd" }),
      ],
      feeds: {
        [BLOG_URL]: { error: new Error("boom") },
        [CHANNEL_URL]: {
          body: atomFeed("MarTech", [videoEntry("v-old", "Old")]),
        },
      },
    });
    // Make only the @broken handle fail.
    h.resolveChannelId.mockImplementation(async (input: string) => {
      if (input === "@broken") throw new Error("resolution failed");
      return UC;
    });

    const first = await scanFeeds(h.deps);
    expect(first.dispatched).toBe(0);
    expect(h.warn).toHaveBeenCalledWith(
      "could not resolve a feed automation",
      expect.objectContaining({ automationId: "auto-2" }),
    );
    expect(h.warn).toHaveBeenCalledWith(
      "could not fetch a feed",
      expect.objectContaining({ url: BLOG_URL }),
    );

    h.feeds[CHANNEL_URL] = {
      body: atomFeed("MarTech", [
        videoEntry("v-new", "New"),
        videoEntry("v-old", "Old"),
      ]),
    };
    const second = await scanFeeds(h.deps);
    expect(second.dispatched).toBe(1);
  });

  it("skips invalid trigger configs without breaking the scan", async () => {
    const h = harness({
      automations: [
        automation("broken", "feeds.new_item", {}),
        automation("good", "feeds.new_item", { url: BLOG_URL }),
      ],
      feeds: {
        [BLOG_URL]: { body: atomFeed("Blog", [{ id: "p1", title: "One", url: "https://blog.example.com/1" }]) },
      },
    });

    await scanFeeds(h.deps);

    expect(h.warn).toHaveBeenCalledWith(
      "skipping a feed automation with an invalid config",
      expect.objectContaining({ automationId: "broken" }),
    );
    expect(watermarkFor(h, BLOG_URL)?.seen).toEqual(["p1"]);
  });
});
