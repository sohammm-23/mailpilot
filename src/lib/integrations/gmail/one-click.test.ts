import { describe, expect, it, vi } from "vitest";

import { FEED_MAX_REDIRECTS } from "@/lib/feeds/fetch";

import { ONE_CLICK_POST_BODY, postOneClickUnsubscribe } from "./one-click";

const PUBLIC_LOOKUP = vi.fn(async () => ["93.184.216.34"]);

function ok(): Response {
  return new Response(null, { status: 200 });
}

describe("postOneClickUnsubscribe", () => {
  it("POSTs List-Unsubscribe=One-Click over https", async () => {
    const fetchImpl = vi.fn(async () => ok());

    await postOneClickUnsubscribe("https://lists.example.com/u/reset", {
      fetchImpl,
      lookup: PUBLIC_LOOKUP,
    });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("https://lists.example.com/u/reset");
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("manual");
    expect(init.body).toBe(ONE_CLICK_POST_BODY);
    expect((init.headers as Record<string, string>)["content-type"]).toBe(
      "application/x-www-form-urlencoded",
    );
  });

  it("rejects plain http without calling fetch", async () => {
    const fetchImpl = vi.fn(async () => ok());

    await expect(
      postOneClickUnsubscribe("http://lists.example.com/u", {
        fetchImpl,
        lookup: PUBLIC_LOOKUP,
      }),
    ).rejects.toThrow(/https/i);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects loopback/private IP literals", async () => {
    const fetchImpl = vi.fn(async () => ok());

    await expect(
      postOneClickUnsubscribe("https://127.0.0.1/u", { fetchImpl }),
    ).rejects.toThrow(/private|loopback/i);
    await expect(
      postOneClickUnsubscribe("https://192.168.1.10/u", { fetchImpl }),
    ).rejects.toThrow(/private|loopback/i);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects a hostname that resolves to a private address", async () => {
    const fetchImpl = vi.fn(async () => ok());
    const lookup = vi.fn(async () => ["10.0.0.5"]);

    await expect(
      postOneClickUnsubscribe("https://lists.example.com/u", {
        fetchImpl,
        lookup,
      }),
    ).rejects.toThrow(/private address/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("re-validates redirect targets and rejects a private one", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://127.0.0.1/u" },
        }),
    );

    await expect(
      postOneClickUnsubscribe("https://lists.example.com/u", {
        fetchImpl,
        lookup: PUBLIC_LOOKUP,
      }),
    ).rejects.toThrow(/private|loopback/i);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("follows at most FEED_MAX_REDIRECTS https hops", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://lists.example.com/next" },
        }),
    );

    await expect(
      postOneClickUnsubscribe("https://lists.example.com/u", {
        fetchImpl,
        lookup: PUBLIC_LOOKUP,
      }),
    ).rejects.toThrow(/too many times/);
    expect(fetchImpl).toHaveBeenCalledTimes(FEED_MAX_REDIRECTS + 1);
  });

  it("throws on a non-2xx response", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 500 }));

    await expect(
      postOneClickUnsubscribe("https://lists.example.com/u", {
        fetchImpl,
        lookup: PUBLIC_LOOKUP,
      }),
    ).rejects.toThrow(/HTTP 500/);
  });
});
