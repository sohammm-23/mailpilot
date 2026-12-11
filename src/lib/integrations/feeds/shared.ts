/**
 * Shared helpers for the generic RSS/Atom integration.
 *
 * Feed URLs are literal-only configuration: an attacker-controlled email must
 * never choose where the worker fetches from. Reddit subreddit shorthand is
 * accepted and mapped to the public `.rss` endpoint.
 */
import type { FieldSpec, TriggerEvent } from "@/lib/workflow/types";
import type { ParsedFeedItem } from "@/lib/feeds/parse";

const BARE_SUBREDDIT = /^\/?r\/([A-Za-z0-9_]+)\/?$/i;
const SUBREDDIT_URL =
  /^(?:https?:\/\/)?(?:www\.|old\.|new\.)?reddit\.com\/r\/([A-Za-z0-9_]+)(?:\/\.rss)?\/?(?:[?#].*)?$/i;

export const FEED_ITEM_OUTPUT_FIELDS: FieldSpec[] = [
  {
    name: "id",
    type: "string",
    description: "Stable item id from the feed (guid/Atom id).",
    required: true,
  },
  {
    name: "title",
    type: "string",
    description: "Item title (untrusted third-party text).",
    required: true,
    untrusted: true,
  },
  {
    name: "url",
    type: "url",
    description: "Public link to the item.",
    required: true,
  },
  {
    name: "author",
    type: "string",
    description: "Author/creator as given by the feed.",
    required: true,
  },
  {
    name: "publishedAt",
    type: "datetime",
    description: "Publication time (ISO 8601).",
    required: true,
  },
  {
    name: "summary",
    type: "string",
    description:
      "Item summary as plain text, HTML stripped and truncated to 1000 chars (untrusted).",
    required: true,
    untrusted: true,
  },
  {
    name: "feedTitle",
    type: "string",
    description: "Title of the feed/subreddit.",
    required: true,
  },
];

export type FeedItemOutput = {
  id: string;
  title: string;
  url: string;
  author: string;
  publishedAt: string;
  summary: string;
  feedTitle: string;
};

/**
 * Turn a user-entered feed reference into an https URL.
 *
 * - `r/india`, `/r/india/`, `reddit.com/r/india` → reddit's `.rss` endpoint;
 * - bare domains get `https://`;
 * - anything else is returned as a normal URL (the safe fetcher enforces https).
 */
export function normalizeFeedUrl(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) throw new Error("A feed URL is required.");

  const bareSubreddit = BARE_SUBREDDIT.exec(trimmed);
  if (bareSubreddit?.[1]) return redditFeedUrl(bareSubreddit[1]);

  const redditUrl = SUBREDDIT_URL.exec(trimmed);
  if (redditUrl?.[1]) return redditFeedUrl(redditUrl[1]);

  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new Error(`"${input}" is not a valid feed URL.`);
  }
  return url.toString();
}

function redditFeedUrl(subreddit: string): string {
  return `https://www.reddit.com/r/${subreddit}/.rss`;
}

export function isRedditFeedUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
    return host === "reddit.com" || host.endsWith(".reddit.com");
  } catch {
    return false;
  }
}

export function feedItemOutput(
  item: ParsedFeedItem,
  feedTitle: string,
): FeedItemOutput {
  return {
    id: item.id,
    title: item.title,
    url: item.url,
    author: item.author,
    publishedAt: item.publishedAt,
    summary: item.summary,
    feedTitle,
  };
}

function refString(event: TriggerEvent, key: string): string {
  const value = event.ref[key];
  return typeof value === "string" ? value : "";
}

/** `hydrate` is CPU-only: the poller put the public fields in `ref`. */
export function hydrateFeedItem(event: TriggerEvent): FeedItemOutput {
  return {
    id: refString(event, "id") || event.eventId,
    title: refString(event, "title"),
    url: refString(event, "url"),
    author: refString(event, "author"),
    publishedAt: refString(event, "publishedAt") || event.occurredAt,
    summary: refString(event, "summary"),
    feedTitle: refString(event, "feedTitle") || refString(event, "channelTitle"),
  };
}

export function matchesKeywords(
  keywords: string[] | undefined,
  title: string,
  summary: string,
): boolean {
  const needles = (keywords ?? []).map((keyword) => keyword.trim()).filter(Boolean);
  if (needles.length === 0) return true;

  const haystack = `${title}\n${summary}`.toLowerCase();
  return needles.some((needle) => haystack.includes(needle.toLowerCase()));
}
