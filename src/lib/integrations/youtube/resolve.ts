/**
 * Resolve a user's YouTube channel reference to a `UC…` channel id.
 *
 * YouTube has no public API for this without a key, so we read the public
 * channel page and pull the id from its canonical link / RSS link / embedded
 * `"channelId"` JSON. This is public-page scraping: YouTube can change its
 * markup at any time, so resolution failures are reported as a normal error and
 * callers can ask the user for the UC… id instead.
 *
 * Resolution is cached by the caller (the worker stores it in `scan_state`) so
 * a broken page does not break every poll.
 */
import {
  FeedFetchError,
  fetchFeed,
  type FeedFetcher,
  type HostLookup,
} from "@/lib/feeds/fetch";

export const YOUTUBE_FEED_BASE = "https://www.youtube.com/feeds/videos.xml";
export const YOUTUBE_CHANNEL_PAGE_BASE = "https://www.youtube.com";

const CHANNEL_ID_PATTERN = /^UC[A-Za-z0-9_-]{22}$/;
const CHANNEL_ID_IN_TEXT = /(UC[A-Za-z0-9_-]{22})/;
const HANDLE_PATTERN = /^[A-Za-z0-9._-]{2,100}$/;
const PLAYLIST_ID_PATTERN = /^[A-Za-z0-9_-]{10,64}$/;

export class ChannelResolutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChannelResolutionError";
  }
}

export type ChannelIdCache = {
  get(input: string): Promise<string | null>;
  set(input: string, channelId: string): Promise<void>;
};

export type ResolveChannelOptions = {
  cache?: ChannelIdCache;
  fetchImpl?: FeedFetcher;
  lookup?: HostLookup;
};

export type ChannelReference =
  | { kind: "id"; id: string; canonical: string }
  | { kind: "handle"; handle: string; canonical: string }
  | { kind: "page"; url: string; canonical: string };

export function channelFeedUrl(channelId: string): string {
  return `${YOUTUBE_FEED_BASE}?channel_id=${encodeURIComponent(channelId)}`;
}

export function playlistFeedUrl(playlistId: string): string {
  return `${YOUTUBE_FEED_BASE}?playlist_id=${encodeURIComponent(playlistId)}`;
}

export function isChannelId(value: string): boolean {
  return CHANNEL_ID_PATTERN.test(value.trim());
}

/** Parse `@handle`, a channel URL, or a raw `UC…` id into a reference. */
export function parseChannelReference(input: string): ChannelReference {
  const trimmed = input.trim();
  if (!trimmed) throw new ChannelResolutionError("A YouTube channel is required.");

  if (isChannelId(trimmed)) {
    return { kind: "id", id: trimmed, canonical: trimmed };
  }

  const channelInUrl = /\/channel\/(UC[A-Za-z0-9_-]{22})/.exec(trimmed);
  if (channelInUrl?.[1]) {
    const id = channelInUrl[1];
    return { kind: "id", id, canonical: id };
  }

  if (trimmed.startsWith("@")) {
    return handleReference(trimmed.slice(1));
  }

  const looksLikeUrl =
    /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ||
    /^(?:www\.|m\.)?youtube\.com\//i.test(trimmed) ||
    /^youtu\.be\//i.test(trimmed);

  if (looksLikeUrl) {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    let url: URL;
    try {
      url = new URL(withScheme);
    } catch {
      throw new ChannelResolutionError(`"${input}" is not a valid YouTube URL.`);
    }

    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    if (host !== "youtube.com" && host !== "m.youtube.com" && host !== "music.youtube.com") {
      throw new ChannelResolutionError(
        "Channel links must point at youtube.com.",
      );
    }

    const segments = url.pathname.split("/").filter(Boolean);
    const first = segments[0] ?? "";

    if (first.startsWith("@")) {
      return handleReference(first.slice(1));
    }
    if ((first === "c" || first === "user") && segments[1]) {
      const page = `${YOUTUBE_CHANNEL_PAGE_BASE}/${first}/${encodeURIComponent(segments[1])}`;
      return { kind: "page", url: page, canonical: page };
    }
    if (first === "channel" && segments[1] && isChannelId(segments[1])) {
      const id = segments[1];
      return { kind: "id", id, canonical: id };
    }

    throw new ChannelResolutionError(
      `Could not find a channel in "${input}". Use an @handle or a /channel/UC… URL.`,
    );
  }

  if (HANDLE_PATTERN.test(trimmed)) return handleReference(trimmed);

  throw new ChannelResolutionError(
    `Could not understand the YouTube channel "${input}". Use an @handle, a channel URL, or a UC… id.`,
  );
}

function handleReference(rawHandle: string): ChannelReference {
  const handle = rawHandle.trim().replace(/\/+$/, "");
  if (!HANDLE_PATTERN.test(handle)) {
    throw new ChannelResolutionError(`"@${handle}" is not a valid YouTube handle.`);
  }
  const canonical = `${YOUTUBE_CHANNEL_PAGE_BASE}/@${handle}`;
  return { kind: "handle", handle, canonical };
}

/** Extract a playlist id from `PL…`, `https://youtube.com/playlist?list=PL…`, etc. */
export function parsePlaylistId(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) throw new ChannelResolutionError("A YouTube playlist is required.");

  const fromQuery = /[?&]list=([A-Za-z0-9_-]{10,64})/.exec(trimmed);
  if (fromQuery?.[1]) return fromQuery[1];

  const fromPath = /\/playlist\/([A-Za-z0-9_-]{10,64})/.exec(trimmed);
  if (fromPath?.[1]) return fromPath[1];

  if (PLAYLIST_ID_PATTERN.test(trimmed)) return trimmed;

  throw new ChannelResolutionError(
    `Could not understand the YouTube playlist "${input}". Use a playlist URL or a PL… id.`,
  );
}

/** Extract a UC… id from a public YouTube channel page. */
export function extractChannelIdFromPage(html: string): string | null {
  const json = /"channelId"\s*:\s*"(UC[A-Za-z0-9_-]{22})"/.exec(html);
  if (json?.[1]) return json[1];

  const rssLinks = html.match(/<link\b[^>]*>/gi) ?? [];
  for (const tag of rssLinks) {
    if (!/application\/rss\+xml/i.test(tag)) continue;
    const match = CHANNEL_ID_IN_TEXT.exec(tag.replace(/&amp;/g, "&"));
    if (match?.[1]) return match[1];
  }

  for (const tag of rssLinks) {
    if (!/rel=["']?canonical/i.test(tag)) continue;
    const match = /\/channel\/(UC[A-Za-z0-9_-]{22})/.exec(tag);
    if (match?.[1]) return match[1];
  }

  const metas = html.match(/<meta\b[^>]*>/gi) ?? [];
  for (const tag of metas) {
    if (!/og:url/i.test(tag)) continue;
    const match = /\/channel\/(UC[A-Za-z0-9_-]{22})/.exec(tag);
    if (match?.[1]) return match[1];
  }

  const generic = /\/channel\/(UC[A-Za-z0-9_-]{22})/.exec(html);
  return generic?.[1] ?? null;
}

export async function resolveChannelId(
  input: string,
  options: ResolveChannelOptions = {},
): Promise<string> {
  const reference = parseChannelReference(input);
  if (reference.kind === "id") return reference.id;

  if (options.cache) {
    try {
      const cached = await options.cache.get(reference.canonical);
      if (cached && isChannelId(cached)) return cached;
    } catch {
      // A cache failure must not block resolution.
    }
  }

  const pageUrl =
    reference.kind === "handle" ? reference.canonical : reference.url;

  let body: string;
  try {
    const response = await fetchFeed(pageUrl, {
      fetchImpl: options.fetchImpl,
      lookup: options.lookup,
    });
    if (response.notModified || response.body === null) {
      throw new ChannelResolutionError(
        `YouTube returned no channel page for "${input}".`,
      );
    }
    body = response.body;
  } catch (error) {
    if (error instanceof ChannelResolutionError) throw error;
    if (error instanceof FeedFetchError) {
      throw new ChannelResolutionError(
        `Could not load the YouTube channel page for "${input}": ${error.message}`,
      );
    }
    throw new ChannelResolutionError(
      `Could not load the YouTube channel page for "${input}".`,
    );
  }

  const channelId = extractChannelIdFromPage(body);
  if (!channelId) {
    throw new ChannelResolutionError(
      `Could not find the channel id for "${input}". YouTube may have changed its page; use the UC… channel id from the channel URL instead.`,
    );
  }

  if (options.cache) {
    try {
      await options.cache.set(reference.canonical, channelId);
    } catch {
      // Caching is an optimisation.
    }
  }

  return channelId;
}
