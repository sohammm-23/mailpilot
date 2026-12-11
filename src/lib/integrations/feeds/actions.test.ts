import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/feeds/fetch", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/feeds/fetch")>();
  return { ...actual, fetchFeed: vi.fn() };
});

import {
  fetchFeed,
  type FeedFetchResult,
} from "@/lib/feeds/fetch";

import { latestItemsAction } from "./actions";

function rssFeed(): string {
  return readFileSync(
    new URL("../../feeds/__fixtures__/wordpress-rss.xml", import.meta.url),
    "utf8",
  );
}

function feedResult(overrides: Partial<FeedFetchResult> = {}): FeedFetchResult {
  return {
    url: "https://blog.example.com/feed",
    status: 200,
    notModified: false,
    body: rssFeed(),
    etag: null,
    lastModified: null,
    contentType: "application/rss+xml",
    ...overrides,
  };
}

beforeEach(() => {
  vi.mocked(fetchFeed).mockReset();
  vi.mocked(fetchFeed).mockResolvedValue(feedResult());
});

describe("feeds.latest_items", () => {
  it("normalises r/<subreddit> and returns items", async () => {
    const result = await latestItemsAction.execute(
      { url: "r/india", max: 1 },
      {} as never,
    );

    expect(fetchFeed).toHaveBeenCalledWith(
      "https://www.reddit.com/r/india/.rss",
    );
    expect(result.output.items).toHaveLength(1);
    expect(result.output.items[0]).toMatchObject({
      id: "https://blog.example.com/?p=123",
      title: "How to ship a fast website",
      author: "Jane Doe",
      feedTitle: "Example Engineering Blog",
    });
    expect(result.summary).toBe(
      "fetched 1 item(s) from Example Engineering Blog",
    );
  });

  it("filters by keywords before applying max", async () => {
    const result = await latestItemsAction.execute(
      { url: "https://blog.example.com/feed", max: 1, keywords: ["Postgres"] },
      {} as never,
    );

    expect(result.output.items).toHaveLength(1);
    expect(result.output.items[0]?.title).toBe(
      "Postgres tips we keep relearning",
    );
  });

  it("returns an empty list when nothing matches", async () => {
    const result = await latestItemsAction.execute(
      {
        url: "https://blog.example.com/feed",
        keywords: ["does-not-exist"],
      },
      {} as never,
    );
    expect(result.output.items).toEqual([]);
    expect(result.summary).toContain("0 item(s)");
  });

  it("fails when the feed has no body", async () => {
    vi.mocked(fetchFeed).mockResolvedValue(
      feedResult({ notModified: true, status: 304, body: null }),
    );

    await expect(
      latestItemsAction.execute(
        { url: "https://blog.example.com/feed" },
        {} as never,
      ),
    ).rejects.toThrow(/no content/i);
  });
});
