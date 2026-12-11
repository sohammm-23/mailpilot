import { describe, expect, it, vi } from "vitest";

import type { FeedFetcher, HostLookup } from "@/lib/feeds/fetch";

import {
  ChannelResolutionError,
  channelFeedUrl,
  extractChannelIdFromPage,
  parseChannelReference,
  parsePlaylistId,
  playlistFeedUrl,
  resolveChannelId,
  type ChannelIdCache,
} from "./resolve";

const UC = `UC${"a".repeat(22)}`;
const PL = `PL${"a".repeat(16)}`;

const PUBLIC_LOOKUP: HostLookup = async () => ["93.184.216.34"];

function fetcher(html: string) {
  return vi.fn<FeedFetcher>(async () => new Response(html, { status: 200 }));
}

function page(head: string): string {
  return `<!doctype html><html><head>${head}</head><body></body></html>`;
}

describe("channel references", () => {
  it("accepts a raw UC… id", () => {
    expect(parseChannelReference(UC)).toEqual({
      kind: "id",
      id: UC,
      canonical: UC,
    });
  });

  it("extracts the id from a channel URL", () => {
    expect(
      parseChannelReference(`https://www.youtube.com/channel/${UC}/videos`),
    ).toMatchObject({ kind: "id", id: UC });
  });

  it.each([
    "@mkbhd",
    "https://www.youtube.com/@mkbhd",
    "youtube.com/@mkbhd/videos",
    "https://m.youtube.com/@mkbhd",
  ])("normalises handle %s", (input) => {
    expect(parseChannelReference(input)).toMatchObject({
      kind: "handle",
      handle: "mkbhd",
      canonical: "https://www.youtube.com/@mkbhd",
    });
  });

  it("keeps legacy /c/ and /user/ pages as page references", () => {
    expect(parseChannelReference("https://www.youtube.com/c/veritasium")).toEqual({
      kind: "page",
      url: "https://www.youtube.com/c/veritasium",
      canonical: "https://www.youtube.com/c/veritasium",
    });
  });

  it("rejects other hosts and nonsense", () => {
    expect(() => parseChannelReference("https://example.com/@mkbhd")).toThrow(
      ChannelResolutionError,
    );
    expect(() => parseChannelReference("!!!")).toThrow(ChannelResolutionError);
  });
});

describe("extractChannelIdFromPage", () => {
  it("reads the embedded channelId JSON", () => {
    expect(
      extractChannelIdFromPage(
        page(`<script>window.ytInitialData = {"channelId":"${UC}"};</script>`),
      ),
    ).toBe(UC);
  });

  it("reads the RSS alternate link whatever the attribute order", () => {
    expect(
      extractChannelIdFromPage(
        page(
          `<link rel="alternate" type="application/rss+xml" title="RSS" href="https://www.youtube.com/feeds/videos.xml?channel_id=${UC}">`,
        ),
      ),
    ).toBe(UC);
  });

  it("falls back to the canonical link and og:url", () => {
    expect(
      extractChannelIdFromPage(
        page(`<link rel="canonical" href="https://www.youtube.com/channel/${UC}">`),
      ),
    ).toBe(UC);
    expect(
      extractChannelIdFromPage(
        page(
          `<meta property="og:url" content="https://www.youtube.com/channel/${UC}">`,
        ),
      ),
    ).toBe(UC);
  });

  it("returns null when the page has no channel", () => {
    expect(extractChannelIdFromPage(page("<title>YouTube</title>"))).toBeNull();
  });
});

describe("resolveChannelId", () => {
  it("returns a UC id without fetching", async () => {
    const fetchImpl = fetcher(page(""));
    await expect(
      resolveChannelId(UC, { fetchImpl, lookup: PUBLIC_LOOKUP }),
    ).resolves.toBe(UC);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("fetches the public @handle page and extracts the id", async () => {
    const fetchImpl = fetcher(
      page(`<script>{"channelId":"${UC}"}</script>`),
    );

    await expect(
      resolveChannelId("@mkbhd", { fetchImpl, lookup: PUBLIC_LOOKUP }),
    ).resolves.toBe(UC);
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://www.youtube.com/@mkbhd",
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("normalises youtube.com/@handle URLs before fetching", async () => {
    const fetchImpl = fetcher(page(`<link rel="canonical" href="/channel/${UC}">`));

    await expect(
      resolveChannelId("youtube.com/@veritasium", {
        fetchImpl,
        lookup: PUBLIC_LOOKUP,
      }),
    ).resolves.toBe(UC);
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://www.youtube.com/@veritasium",
      expect.anything(),
    );
  });

  it("uses the cache and stores new resolutions", async () => {
    const cached = new Map<string, string>();
    const cache: ChannelIdCache = {
      get: vi.fn(async (key) => cached.get(key) ?? null),
      set: vi.fn(async (key, id) => {
        cached.set(key, id);
      }),
    };
    const fetchImpl = fetcher(page(`<script>{"channelId":"${UC}"}</script>`));

    await expect(
      resolveChannelId("@mkbhd", { cache, fetchImpl, lookup: PUBLIC_LOOKUP }),
    ).resolves.toBe(UC);
    expect(cache.set).toHaveBeenCalledWith("https://www.youtube.com/@mkbhd", UC);

    await expect(
      resolveChannelId("@mkbhd", { cache, fetchImpl, lookup: PUBLIC_LOOKUP }),
    ).resolves.toBe(UC);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("fails clearly when the page has no channel id", async () => {
    const fetchImpl = fetcher(page("<title>YouTube</title>"));

    await expect(
      resolveChannelId("@nobody", { fetchImpl, lookup: PUBLIC_LOOKUP }),
    ).rejects.toThrow(/Could not find the channel id/);
  });
});

describe("playlists", () => {
  it("accepts bare ids and playlist/watch URLs", () => {
    expect(parsePlaylistId(PL)).toBe(PL);
    expect(
      parsePlaylistId(`https://www.youtube.com/playlist?list=${PL}`),
    ).toBe(PL);
    expect(
      parsePlaylistId(`https://www.youtube.com/watch?v=abc&list=${PL}`),
    ).toBe(PL);
  });

  it("rejects nonsense", () => {
    expect(() => parsePlaylistId("not a playlist")).toThrow(
      ChannelResolutionError,
    );
  });

  it("builds the public feed URLs", () => {
    expect(channelFeedUrl(UC)).toBe(
      "https://www.youtube.com/feeds/videos.xml?channel_id=" + UC,
    );
    expect(playlistFeedUrl(PL)).toBe(
      "https://www.youtube.com/feeds/videos.xml?playlist_id=" + PL,
    );
  });
});
