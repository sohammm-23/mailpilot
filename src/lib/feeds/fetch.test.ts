import { describe, expect, it, vi } from "vitest";

import {
  FEED_MAX_BYTES,
  FEED_USER_AGENT,
  FeedFetchError,
  fetchFeed,
  isBlockedHostname,
  isBlockedIpLiteral,
  type FeedFetcher,
  type HostLookup,
} from "./fetch";

const PUBLIC_LOOKUP: HostLookup = async () => ["93.184.216.34"];
const PRIVATE_LOOKUP: HostLookup = async () => ["127.0.0.1"];

function response(
  body: BodyInit | null,
  init: ResponseInit = {},
): Response {
  return new Response(body, init);
}

function fetcher(
  handler: (url: string, init: RequestInit) => Response | Promise<Response>,
): FeedFetcher & ReturnType<typeof vi.fn> {
  return vi.fn(handler) as FeedFetcher & ReturnType<typeof vi.fn>;
}

describe("SSRF guard", () => {
  it.each([
    "10.0.0.1",
    "10.255.255.255",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "127.0.0.1",
    "127.1.2.3",
    "0.0.0.0",
    "169.254.169.254",
    "::1",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "::ffff:127.0.0.1",
  ])("blocks private IP literal %s", (host) => {
    expect(isBlockedIpLiteral(host)).toBe(true);
  });

  it.each(["8.8.8.8", "172.32.0.1", "93.184.216.34", "2606:4700::1111"])(
    "allows public IP literal %s",
    (host) => {
      expect(isBlockedIpLiteral(host)).toBe(false);
    },
  );

  it.each(["localhost", "api.localhost", "printer.local", "local"])(
    "blocks local hostname %s",
    (host) => {
      expect(isBlockedHostname(host)).toBe(true);
    },
  );

  it("does not block ordinary public hostnames", () => {
    expect(isBlockedHostname("example.com")).toBe(false);
    expect(isBlockedHostname("www.youtube.com")).toBe(false);
    expect(isBlockedHostname("feeds.feedburner.com")).toBe(false);
  });

  it("rejects an https URL whose hostname resolves to a private address", async () => {
    const impl = fetcher(() => response("should not be fetched"));

    await expect(
      fetchFeed("https://evil.example/feed", {
        fetchImpl: impl,
        lookup: PRIVATE_LOOKUP,
      }),
    ).rejects.toMatchObject({ code: "blocked-host" });
    expect(impl).not.toHaveBeenCalled();
  });

  it.each([
    "https://localhost/feed",
    "https://10.0.0.1/feed",
    "https://169.254.169.254/latest/meta-data",
    "https://[::1]/feed",
    "https://printer.local/feed",
  ])("rejects unsafe host %s", async (url) => {
    const impl = fetcher(() => response("nope"));

    await expect(
      fetchFeed(url, { fetchImpl: impl, lookup: PUBLIC_LOOKUP }),
    ).rejects.toMatchObject({ code: "blocked-host" });
    expect(impl).not.toHaveBeenCalled();
  });

  it("rejects plain http except an explicitly allowed loopback fixture", async () => {
    const impl = fetcher(() => response("<rss/>"));

    await expect(
      fetchFeed("http://example.com/feed", {
        fetchImpl: impl,
        lookup: PUBLIC_LOOKUP,
      }),
    ).rejects.toMatchObject({ code: "insecure-scheme" });

    await expect(
      fetchFeed("http://localhost:4310/feed", {
        fetchImpl: impl,
        allowInsecureLocalhost: true,
      }),
    ).resolves.toMatchObject({ status: 200, body: "<rss/>" });

    // The test escape hatch never opens https://localhost.
    await expect(
      fetchFeed("https://localhost/feed", {
        fetchImpl: impl,
        allowInsecureLocalhost: true,
        lookup: PUBLIC_LOOKUP,
      }),
    ).rejects.toMatchObject({ code: "blocked-host" });
  });

  it("rejects non-http(s) schemes and malformed URLs", async () => {
    const impl = fetcher(() => response("nope"));

    await expect(
      fetchFeed("ftp://example.com/feed", {
        fetchImpl: impl,
        lookup: PUBLIC_LOOKUP,
      }),
    ).rejects.toMatchObject({ code: "insecure-scheme" });

    await expect(
      fetchFeed("definitely not a url", {
        fetchImpl: impl,
        lookup: PUBLIC_LOOKUP,
      }),
    ).rejects.toMatchObject({ code: "invalid-url" });
  });
});

describe("fetchFeed", () => {
  it("sends a generic User-Agent, accepts headers and conditional headers", async () => {
    const impl = fetcher((_url, init) => {
      const headers = init.headers as Record<string, string>;
      expect(headers["user-agent"]).toBe(FEED_USER_AGENT);
      expect(headers["if-none-match"]).toBe('"abc"');
      expect(headers["if-modified-since"]).toBe("Wed, 10 Dec 2026 09:00:00 GMT");
      return response("<rss/>", {
        status: 200,
        headers: { etag: '"new"', "content-type": "application/rss+xml" },
      });
    });

    const result = await fetchFeed("https://example.com/feed", {
      fetchImpl: impl,
      lookup: PUBLIC_LOOKUP,
      etag: '"abc"',
      lastModified: "Wed, 10 Dec 2026 09:00:00 GMT",
    });

    expect(result).toMatchObject({
      url: "https://example.com/feed",
      status: 200,
      notModified: false,
      body: "<rss/>",
      etag: '"new"',
      contentType: "application/rss+xml",
    });
  });

  it("returns notModified for a 304 without a body", async () => {
    const impl = fetcher(() =>
      response(null, { status: 304, headers: { etag: '"same"' } }),
    );

    const result = await fetchFeed("https://example.com/feed", {
      fetchImpl: impl,
      lookup: PUBLIC_LOOKUP,
      etag: '"same"',
    });

    expect(result.notModified).toBe(true);
    expect(result.status).toBe(304);
    expect(result.body).toBeNull();
    expect(result.etag).toBe('"same"');
  });

  it("follows up to three redirects and reports the final URL", async () => {
    const impl = fetcher((url) => {
      if (url === "https://example.com/feed") {
        return response(null, {
          status: 301,
          headers: { location: "/feed-2" },
        });
      }
      if (url === "https://example.com/feed-2") {
        return response(null, {
          status: 302,
          headers: { location: "https://cdn.example.net/feed-3" },
        });
      }
      return response("<rss/>", { status: 200 });
    });

    const result = await fetchFeed("https://example.com/feed", {
      fetchImpl: impl,
      lookup: PUBLIC_LOOKUP,
    });

    expect(impl).toHaveBeenCalledTimes(3);
    expect(result.url).toBe("https://cdn.example.net/feed-3");
    expect(result.body).toBe("<rss/>");
  });

  it("rejects a redirect that points at a private address", async () => {
    const impl = fetcher((url) => {
      if (url === "https://example.com/feed") {
        return response(null, {
          status: 302,
          headers: { location: "https://169.254.169.254/latest" },
        });
      }
      return response("should not be fetched");
    });

    await expect(
      fetchFeed("https://example.com/feed", {
        fetchImpl: impl,
        lookup: PUBLIC_LOOKUP,
      }),
    ).rejects.toMatchObject({ code: "blocked-host" });
    expect(impl).toHaveBeenCalledTimes(1);
  });

  it("stops after three redirects", async () => {
    let hop = 0;
    const impl = fetcher((url) => {
      hop += 1;
      return response(null, {
        status: 301,
        headers: { location: `${url}/next` },
      });
    });

    await expect(
      fetchFeed("https://example.com/feed", {
        fetchImpl: impl,
        lookup: PUBLIC_LOOKUP,
      }),
    ).rejects.toMatchObject({ code: "too-many-redirects" });
    expect(hop).toBe(4); // original + 3 redirects, then the 4th redirect fails

    expect(FEED_MAX_BYTES).toBe(2 * 1024 * 1024);
  });

  it("rejects a response with an oversized Content-Length before reading", async () => {
    const impl = fetcher(() =>
      response("<rss/>", {
        status: 200,
        headers: { "content-length": String(FEED_MAX_BYTES + 1) },
      }),
    );

    await expect(
      fetchFeed("https://example.com/feed", {
        fetchImpl: impl,
        lookup: PUBLIC_LOOKUP,
      }),
    ).rejects.toMatchObject({ code: "too-large" });
  });

  it("stops streaming a body that exceeds the byte cap", async () => {
    const impl = fetcher(() =>
      response("0123456789", { status: 200 }),
    );

    await expect(
      fetchFeed("https://example.com/feed", {
        fetchImpl: impl,
        lookup: PUBLIC_LOOKUP,
        maxBytes: 5,
      }),
    ).rejects.toMatchObject({ code: "too-large" });
  });

  it("times out a hanging request", async () => {
    const impl = fetcher(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    );

    await expect(
      fetchFeed("https://example.com/feed", {
        fetchImpl: impl,
        lookup: PUBLIC_LOOKUP,
        timeoutMs: 10,
      }),
    ).rejects.toMatchObject({ code: "timeout" });
  });

  it("reports HTTP failures with their status", async () => {
    const impl = fetcher(() => response("rate limited", { status: 429 }));

    await expect(
      fetchFeed("https://example.com/feed", {
        fetchImpl: impl,
        lookup: PUBLIC_LOOKUP,
      }),
    ).rejects.toMatchObject({ code: "http-error", status: 429 });
  });

  it("wraps network failures as FeedFetchError", async () => {
    const impl = fetcher(() => {
      throw new TypeError("network down");
    });

    await expect(
      fetchFeed("https://example.com/feed", {
        fetchImpl: impl,
        lookup: PUBLIC_LOOKUP,
      }),
    ).rejects.toBeInstanceOf(FeedFetchError);
  });
});

describe("SSRF guard — extra ranges", () => {
  it("blocks carrier-grade NAT and the whole fe80::/10 range", async () => {
    const { isBlockedIpLiteral } = await import("./fetch");
    expect(isBlockedIpLiteral("100.64.0.1")).toBe(true);
    expect(isBlockedIpLiteral("100.127.255.255")).toBe(true);
    expect(isBlockedIpLiteral("100.128.0.1")).toBe(false);
    expect(isBlockedIpLiteral("febf::1")).toBe(true);
    expect(isBlockedIpLiteral("8.8.8.8")).toBe(false);
  });
});
