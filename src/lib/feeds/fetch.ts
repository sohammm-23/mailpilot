/**
 * Safe fetcher for public RSS/Atom feeds and public YouTube pages.
 *
 * Threat model: feed URLs and channel handles come from users, so the worker
 * must not be usable as a proxy for internal services (SSRF). Every hop is
 * checked, not just the first URL:
 *
 * - https only (plain http is allowed for loopback hosts only when a caller
 *   explicitly opts in, which tests use for local servers);
 * - private/loopback/link-local IP literals and `localhost` / `*.local`
 *   hostnames are rejected;
 * - hostnames are resolved and every resolved address is checked too;
 * - redirects are followed manually, at most 3, and re-validated each time;
 * - a 10 second total timeout and a 2 MB response cap.
 *
 * The User-Agent is generic on purpose: it identifies the software, not the
 * user. We send `If-None-Match` / `If-Modified-Since` when the caller passes the
 * ETag / Last-Modified values stored in `scan_state`.
 */
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

export const FEED_USER_AGENT = "mailpilot-feed-reader/0.1";
export const FEED_TIMEOUT_MS = 10_000;
export const FEED_MAX_BYTES = 2 * 1024 * 1024;
export const FEED_MAX_REDIRECTS = 3;

export type FeedFetchErrorCode =
  | "invalid-url"
  | "insecure-scheme"
  | "blocked-host"
  | "too-many-redirects"
  | "too-large"
  | "timeout"
  | "http-error"
  | "invalid-response";

export class FeedFetchError extends Error {
  readonly code: FeedFetchErrorCode;
  readonly status?: number;

  constructor(code: FeedFetchErrorCode, message: string, status?: number) {
    super(message);
    this.name = "FeedFetchError";
    this.code = code;
    if (status !== undefined) this.status = status;
  }
}

export type FeedFetcher = (url: string, init: RequestInit) => Promise<Response>;
export type HostLookup = (hostname: string) => Promise<string[]>;

export type FetchFeedOptions = {
  etag?: string | null;
  lastModified?: string | null;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  fetchImpl?: FeedFetcher;
  lookup?: HostLookup;
  /**
   * Test-only escape hatch for a local fixture server. Allows `http://` to a
   * loopback hostname/IP; it never allows private hosts over https.
   */
  allowInsecureLocalhost?: boolean;
};

export type FeedFetchResult = {
  /** Final URL after redirects. */
  url: string;
  status: number;
  notModified: boolean;
  /** `null` for 304 responses. */
  body: string | null;
  etag: string | null;
  lastModified: string | null;
  contentType: string | null;
};

// ---------------------------------------------------------------------------
// SSRF guard
// ---------------------------------------------------------------------------

function stripIpv6Brackets(hostname: string): string {
  if (hostname.startsWith("[") && hostname.endsWith("]")) {
    return hostname.slice(1, -1);
  }
  return hostname;
}

/** Lower-case and remove a trailing root dot, keeping IPv6 brackets off. */
export function normalizeHostname(hostname: string): string {
  let value = stripIpv6Brackets(hostname.trim().toLowerCase());
  if (value.endsWith(".")) value = value.slice(0, -1);
  return value;
}

function isBlockedIpv4(address: string): boolean {
  const parts = address.split(".");
  if (parts.length !== 4) return false;
  const octets = parts.map((part) => Number(part));
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) {
    return false;
  }

  const [a, b] = octets as [number, number, number, number];
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 0) return true; // 0.0.0.0/8 "this network"
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 carrier-grade NAT
  return false;
}

function isBlockedIpv6(address: string): boolean {
  const value = address.toLowerCase();

  if (value === "::1") return true; // loopback
  if (value === "::") return true; // unspecified

  // IPv4-mapped addresses (::ffff:127.0.0.1) are checked as IPv4.
  const mapped = value.startsWith("::ffff:") ? value.slice("::ffff:".length) : null;
  if (mapped && isIP(mapped) === 4) return isBlockedIpv4(mapped);

  if (value.startsWith("fc") || value.startsWith("fd")) return true; // fc00::/7
  if (/^fe[89ab][0-9a-f]?:/.test(value)) return true; // fe80::/10 link-local
  return false;
}

/** True for an IP literal inside a private, loopback or link-local range. */
export function isBlockedIpLiteral(hostname: string): boolean {
  const value = normalizeHostname(hostname);
  const version = isIP(value);
  if (version === 4) return isBlockedIpv4(value);
  if (version === 6) return isBlockedIpv6(value);
  return false;
}

/** True for `localhost`, `*.localhost`, `*.local`, or a blocked IP literal. */
export function isBlockedHostname(hostname: string): boolean {
  const value = normalizeHostname(hostname);
  if (!value) return true;
  if (value === "localhost" || value.endsWith(".localhost")) return true;
  if (value === "local" || value.endsWith(".local")) return true;
  return isBlockedIpLiteral(value);
}

export function isLoopbackHostname(hostname: string): boolean {
  const value = normalizeHostname(hostname);
  if (value === "localhost" || value.endsWith(".localhost")) return true;
  if (value === "::1") return true;
  return /^127\./.test(value);
}

const defaultLookup: HostLookup = async (hostname) => {
  const results = await dnsLookup(hostname, { all: true, verbatim: true });
  return results.map((result) => result.address);
};

function privateAddressError(hostname: string, address: string): FeedFetchError {
  return new FeedFetchError(
    "blocked-host",
    `Refusing to fetch "${hostname}": it resolves to the private address ${address}.`,
  );
}

/**
 * Validate one URL (initial or redirect target). Throws `FeedFetchError` when
 * the scheme or host is not allowed.
 */
export async function assertSafeFeedUrl(
  url: URL,
  options: { lookup?: HostLookup; allowInsecureLocalhost?: boolean } = {},
): Promise<void> {
  const hostname = normalizeHostname(url.hostname);
  if (!hostname) {
    throw new FeedFetchError("invalid-url", `Invalid feed URL "${url.toString()}".`);
  }

  if (url.protocol === "http:") {
    if (!options.allowInsecureLocalhost || !isLoopbackHostname(hostname)) {
      throw new FeedFetchError(
        "insecure-scheme",
        `Feed URL must use https (got "${url.protocol}//${hostname}").`,
      );
    }
    // Loopback fixtures only; no DNS check needed (and localhost is normally
    // blocked, so this branch must stay explicit).
    return;
  }

  if (url.protocol !== "https:") {
    throw new FeedFetchError(
      "insecure-scheme",
      `Feed URL must use https (got "${url.protocol}").`,
    );
  }

  if (isBlockedHostname(hostname)) {
    throw new FeedFetchError(
      "blocked-host",
      `Refusing to fetch "${hostname}": private, loopback and local hostnames are not allowed.`,
    );
  }

  if (isIP(hostname) !== 0) return;

  const resolve = options.lookup ?? defaultLookup;
  let addresses: string[];
  try {
    addresses = await resolve(hostname);
  } catch {
    throw new FeedFetchError(
      "invalid-url",
      `Could not resolve the feed host "${hostname}".`,
    );
  }

  if (addresses.length === 0) {
    throw new FeedFetchError(
      "invalid-url",
      `The feed host "${hostname}" did not resolve to any address.`,
    );
  }
  for (const address of addresses) {
    if (isBlockedHostname(address)) throw privateAddressError(hostname, address);
  }
}

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

function defaultFetch(url: string, init: RequestInit): Promise<Response> {
  return fetch(url, init);
}

function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

function parseUrl(raw: string): URL {
  try {
    return new URL(raw);
  } catch {
    throw new FeedFetchError("invalid-url", `Invalid feed URL "${raw}".`);
  }
}

function contentLengthTooLarge(response: Response, maxBytes: number): boolean {
  const header = response.headers.get("content-length");
  if (!header) return false;
  const length = Number(header);
  return Number.isFinite(length) && length > maxBytes;
}

async function readBodyLimited(
  response: Response,
  maxBytes: number,
): Promise<string> {
  if (!response.body) return "";

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let received = 0;
  let text = "";

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new FeedFetchError(
          "too-large",
          `Feed response is larger than the ${maxBytes} byte limit.`,
        );
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }

  text += decoder.decode();
  return text;
}

function requestHeaders(
  etag: string | null | undefined,
  lastModified: string | null | undefined,
): Record<string, string> {
  const headers: Record<string, string> = {
    "user-agent": FEED_USER_AGENT,
    accept:
      "application/atom+xml, application/rss+xml, application/xml, text/xml;q=0.9, text/html;q=0.8, */*;q=0.7",
  };
  if (etag) headers["if-none-match"] = etag;
  if (lastModified) headers["if-modified-since"] = lastModified;
  return headers;
}

/**
 * Fetch a public feed or page. Responses are decoded as UTF-8 text; feeds that
 * declare another encoding are rare and still parse as long as they are ASCII
 * compatible.
 */
export async function fetchFeed(
  rawUrl: string,
  options: FetchFeedOptions = {},
): Promise<FeedFetchResult> {
  const timeoutMs = Math.max(1, options.timeoutMs ?? FEED_TIMEOUT_MS);
  const maxBytes = Math.max(1, options.maxBytes ?? FEED_MAX_BYTES);
  const maxRedirects = Math.max(0, options.maxRedirects ?? FEED_MAX_REDIRECTS);
  const doFetch = options.fetchImpl ?? defaultFetch;
  const allowInsecureLocalhost = options.allowInsecureLocalhost === true;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let current = parseUrl(rawUrl.trim());
    const headers = requestHeaders(options.etag, options.lastModified);

    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      await assertSafeFeedUrl(current, {
        lookup: options.lookup,
        allowInsecureLocalhost,
      });

      let response: Response;
      try {
        response = await doFetch(current.toString(), {
          method: "GET",
          redirect: "manual",
          signal: controller.signal,
          headers,
        });
      } catch (error) {
        if (controller.signal.aborted) {
          throw new FeedFetchError(
            "timeout",
            `Feed request timed out after ${timeoutMs} ms.`,
          );
        }
        throw new FeedFetchError(
          "invalid-response",
          `Could not fetch the feed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }

      if (isRedirect(response.status)) {
        if (hop >= maxRedirects) {
          throw new FeedFetchError(
            "too-many-redirects",
            `Feed redirected more than ${maxRedirects} times.`,
          );
        }
        const location = response.headers.get("location");
        if (!location) {
          throw new FeedFetchError(
            "invalid-response",
            `Feed responded with ${response.status} but no Location header.`,
          );
        }
        current = new URL(location, current);
        continue;
      }

      const etag = response.headers.get("etag");
      const lastModified = response.headers.get("last-modified");
      const contentType = response.headers.get("content-type");

      if (response.status === 304) {
        return {
          url: current.toString(),
          status: 304,
          notModified: true,
          body: null,
          etag,
          lastModified,
          contentType,
        };
      }

      if (!response.ok) {
        throw new FeedFetchError(
          "http-error",
          `Feed request failed with HTTP ${response.status}.`,
          response.status,
        );
      }

      if (contentLengthTooLarge(response, maxBytes)) {
        throw new FeedFetchError(
          "too-large",
          `Feed response is larger than the ${maxBytes} byte limit.`,
        );
      }

      let body: string;
      try {
        body = await readBodyLimited(response, maxBytes);
      } catch (error) {
        if (controller.signal.aborted) {
          throw new FeedFetchError(
            "timeout",
            `Feed request timed out after ${timeoutMs} ms.`,
          );
        }
        throw error;
      }

      return {
        url: current.toString(),
        status: response.status,
        notModified: false,
        body,
        etag,
        lastModified,
        contentType,
      };
    }

    throw new FeedFetchError(
      "too-many-redirects",
      `Feed redirected more than ${maxRedirects} times.`,
    );
  } finally {
    clearTimeout(timer);
  }
}
