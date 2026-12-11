import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/feeds/fetch", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/feeds/fetch")>();
  return { ...actual, fetchFeed: vi.fn() };
});

vi.mock("./resolve", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./resolve")>();
  return { ...actual, resolveChannelId: vi.fn() };
});

import {
  fetchFeed,
  type FeedFetchResult,
} from "@/lib/feeds/fetch";

import { latestVideosAction, latestVideosInputSchema } from "./actions";
import { resolveChannelId } from "./resolve";

const UC = `UC${"a".repeat(22)}`;

function youtubeFeed(): string {
  return readFileSync(
    new URL("../../feeds/__fixtures__/youtube-channel.xml", import.meta.url),
    "utf8",
  );
}

function feedResult(overrides: Partial<FeedFetchResult> = {}): FeedFetchResult {
  return {
    url: `https://www.youtube.com/feeds/videos.xml?channel_id=${UC}`,
    status: 200,
    notModified: false,
    body: youtubeFeed(),
    etag: null,
    lastModified: null,
    contentType: "application/atom+xml",
    ...overrides,
  };
}

beforeEach(() => {
  vi.mocked(resolveChannelId).mockReset();
  vi.mocked(fetchFeed).mockReset();
  vi.mocked(resolveChannelId).mockResolvedValue(UC);
  vi.mocked(fetchFeed).mockResolvedValue(feedResult());
});

describe("youtube.latest_videos", () => {
  it("resolves the channel and returns the newest videos", async () => {
    const result = await latestVideosAction.execute(
      { channel: "@mkbhd" },
      {} as never,
    );

    expect(resolveChannelId).toHaveBeenCalledWith("@mkbhd");
    expect(fetchFeed).toHaveBeenCalledWith(
      `https://www.youtube.com/feeds/videos.xml?channel_id=${UC}`,
    );
    expect(result.output.videos).toHaveLength(2);
    expect(result.output.videos[0]).toMatchObject({
      videoId: "abc123DEF_-",
      title: "iPhone 17 Review: The One to Buy!",
      url: "https://www.youtube.com/watch?v=abc123DEF_-",
      channelTitle: "Marques Brownlee",
      publishedAt: "2026-09-20T14:00:00.000Z",
      thumbnail: "https://i3.ytimg.com/vi/abc123DEF_-/hqdefault.jpg",
    });
    expect(result.summary).toBe(
      "fetched 2 latest video(s) from Marques Brownlee",
    );
  });

  it("honours the max input", async () => {
    const result = await latestVideosAction.execute(
      { channel: "@mkbhd", max: 1 },
      {} as never,
    );
    expect(result.output.videos).toHaveLength(1);
  });

  it("validates the max range", () => {
    expect(() => latestVideosInputSchema.parse({ channel: "@x", max: 0 })).toThrow();
    expect(() => latestVideosInputSchema.parse({ channel: "@x", max: 11 })).toThrow();
    expect(latestVideosInputSchema.parse({ channel: "@x" }).max).toBeUndefined();
  });

  it("fails when the feed has no body", async () => {
    vi.mocked(fetchFeed).mockResolvedValue(
      feedResult({ notModified: true, status: 304, body: null }),
    );

    await expect(
      latestVideosAction.execute({ channel: "@mkbhd" }, {} as never),
    ).rejects.toThrow(/no feed/i);
  });
});
