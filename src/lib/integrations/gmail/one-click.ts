/**
 * RFC 8058 one-click unsubscribe POST.
 *
 * The URL comes from an untrusted email header, so this reuses the feed
 * fetcher's SSRF guard: https only, private/loopback hosts rejected (including
 * after DNS resolution), manual redirects re-validated at every hop, and a 10s
 * timeout. Plain http is never followed.
 */
import {
  FEED_MAX_REDIRECTS,
  FEED_TIMEOUT_MS,
  assertSafeFeedUrl,
  type FetchFeedOptions,
  type HostLookup,
} from "@/lib/feeds/fetch";

export const ONE_CLICK_POST_BODY = "List-Unsubscribe=One-Click";
export const ONE_CLICK_USER_AGENT = "mailpilot-unsubscribe/0.1";

export type OneClickFetchOptions = {
  timeoutMs?: number;
  maxRedirects?: number;
  fetchImpl?: FetchFeedOptions["fetchImpl"];
  lookup?: HostLookup;
};

function isRedirect(status: number): boolean {
  return (
    status === 301 ||
    status === 302 ||
    status === 303 ||
    status === 307 ||
    status === 308
  );
}

/**
 * POST `List-Unsubscribe=One-Click` to an https unsubscribe endpoint.
 * Throws on a non-2xx response, an unsafe URL or a timeout.
 */
export async function postOneClickUnsubscribe(
  rawUrl: string,
  options: OneClickFetchOptions = {},
): Promise<void> {
  const timeoutMs = Math.max(1, options.timeoutMs ?? FEED_TIMEOUT_MS);
  const maxRedirects = Math.max(0, options.maxRedirects ?? FEED_MAX_REDIRECTS);
  const doFetch = options.fetchImpl ?? fetch;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let current: URL;
    try {
      current = new URL(rawUrl.trim());
    } catch {
      throw new Error("The unsubscribe link is not a valid URL");
    }

    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      await assertSafeFeedUrl(current, { lookup: options.lookup });

      const response = await doFetch(current.toString(), {
        method: "POST",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "user-agent": ONE_CLICK_USER_AGENT,
        },
        body: ONE_CLICK_POST_BODY,
      });

      if (isRedirect(response.status)) {
        if (hop >= maxRedirects) {
          throw new Error("The unsubscribe link redirected too many times");
        }
        const location = response.headers.get("location");
        if (!location) {
          throw new Error(
            `The unsubscribe link returned ${response.status} without a Location header`,
          );
        }
        current = new URL(location, current);
        continue;
      }

      // We never read the body; release the connection.
      await response.body?.cancel().catch(() => undefined);

      if (!response.ok) {
        throw new Error(
          `The unsubscribe request failed with HTTP ${response.status}`,
        );
      }
      return;
    }

    throw new Error("The unsubscribe link redirected too many times");
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(
        `The unsubscribe request timed out after ${timeoutMs} ms`,
      );
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
