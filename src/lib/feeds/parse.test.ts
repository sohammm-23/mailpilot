import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  FeedParseError,
  decodeEntities,
  htmlToText,
  parseFeed,
} from "./parse";

function fixture(name: string): string {
  return readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), "utf8");
}

describe("entity decoding", () => {
  it("decodes named, decimal and hex entities", () => {
    expect(
      decodeEntities("Tom &amp; Jerry &lt;3 &#39;quoted&#x27; &quot;yes&quot;"),
    ).toBe("Tom & Jerry <3 'quoted' \"yes\"");
  });

  it("leaves unknown or malformed entities alone", () => {
    expect(decodeEntities("R&D &unknown; 100% &")).toBe("R&D &unknown; 100% &");
  });
});

describe("htmlToText", () => {
  it("strips tags/scripts and decodes HTML entities from escaped HTML", () => {
    expect(
      htmlToText("<div>Hello <strong>world</strong> &amp; friends</div>"),
    ).toBe("Hello world & friends");
    expect(htmlToText("<script>alert(1)</script>Visible")).toBe("Visible");
    expect(htmlToText("<p>a</p>\n\n  <p>b</p>")).toBe("a b");
  });
});

describe("parseFeed — YouTube channel Atom", () => {
  const feed = parseFeed(fixture("youtube-channel.xml"));

  it("reads the channel title and format", () => {
    expect(feed.format).toBe("atom");
    expect(feed.title).toBe("Marques Brownlee");
    expect(feed.items).toHaveLength(2);
  });

  it("maps YouTube media:group fields and yt:videoId", () => {
    const [video, second] = feed.items;
    expect(video).toMatchObject({
      id: "yt:video:abc123DEF_-",
      title: "iPhone 17 Review: The One to Buy!",
      url: "https://www.youtube.com/watch?v=abc123DEF_-",
      publishedAt: "2026-09-20T14:00:00.000Z",
      author: "Marques Brownlee",
      summary:
        "Our full review of the iPhone 17 — battery, camera & more. 'Great' value at $799.",
      mediaThumbnail: "https://i3.ytimg.com/vi/abc123DEF_-/hqdefault.jpg",
    });
    expect(second?.id).toBe("yt:video:XYZ987ghi-jk");
    expect(second?.summary).toBe(
      "The best phones of the year, picked by you. Timestamps below.",
    );
  });
});

describe("parseFeed — Reddit Atom", () => {
  const feed = parseFeed(fixture("reddit-atom.xml"));

  it("reads entries, authors and escaped HTML content", () => {
    expect(feed.format).toBe("atom");
    expect(feed.title).toBe("r/india");
    expect(feed.items).toHaveLength(2);

    const [post, second] = feed.items;
    expect(post).toMatchObject({
      id: "t3_1abc234",
      title: "A quiet lake near Nainital & some chai",
      url: "https://www.reddit.com/r/india/comments/1abc234/a_quiet_lake_near_nainital/",
      publishedAt: "2026-12-10T12:20:00.000Z",
      author: "/u/quiet_observer",
      summary: "A photo of a quiet lake near Nainital & some chai.",
    });
    expect(second?.summary).toBe(
      "The metro's new line is finally open. What do you think about the fares?",
    );
  });
});

describe("parseFeed — WordPress RSS 2.0", () => {
  const feed = parseFeed(fixture("wordpress-rss.xml"));

  it("reads channel metadata, CDATA titles and dc:creator", () => {
    expect(feed.format).toBe("rss");
    expect(feed.title).toBe("Example Engineering Blog");
    expect(feed.items).toHaveLength(2);

    const [post, second] = feed.items;
    expect(post).toMatchObject({
      id: "https://blog.example.com/?p=123",
      title: "How to ship a fast website",
      url: "https://blog.example.com/fast-website/",
      publishedAt: "2026-12-10T09:30:00.000Z",
      author: "Jane Doe",
      summary: "Performance is a feature & a habit. Don't skip it.",
      mediaThumbnail: "https://blog.example.com/img/fast.jpg",
    });
    expect(second?.author).toBe("Sam");
    expect(second?.summary).toBe("Indexes, vacuum and the query planner.");
  });
});

describe("parseFeed — tolerance and failures", () => {
  it("parses a truncated but recognisable feed", () => {
    const feed = parseFeed(fixture("malformed.xml"));

    expect(feed.format).toBe("rss");
    expect(feed.title).toBe("Broken but recognisable");
    expect(feed.items).toHaveLength(1);
    expect(feed.items[0]).toMatchObject({
      title: "Half an item & still readable",
      url: "https://broken.example.com/half",
      publishedAt: "",
      summary: "A description with a stray ampersand & and no closing tags.",
    });
  });

  it("truncates summaries to 1000 characters", () => {
    const long = "a".repeat(1500);
    const xml = `<feed xmlns="http://www.w3.org/2005/Atom"><title>T</title><entry><id>x</id><title>Long</title><content type="html">${long}</content></entry></feed>`;
    expect(parseFeed(xml).items[0]?.summary).toHaveLength(1000);
  });

  it("rejects documents that are not feeds", () => {
    expect(() => parseFeed("")).toThrow(FeedParseError);
    expect(() => parseFeed("<html><body>not a feed</body></html>")).toThrow(
      /Not an RSS or Atom feed/,
    );
  });
});
