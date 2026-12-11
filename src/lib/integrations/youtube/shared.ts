/**
 * Shared shapes for the YouTube integration. Visual data only: the public
 * channel/playlist feed is the source of truth, never the user's account.
 */
import type { FieldSpec, TriggerEvent } from "@/lib/workflow/types";
import type { ParsedFeedItem } from "@/lib/feeds/parse";

export const YOUTUBE_VIDEO_OUTPUT_FIELDS: FieldSpec[] = [
  {
    name: "videoId",
    type: "string",
    description: "YouTube video id (the `v=` value in the watch URL).",
    required: true,
  },
  {
    name: "title",
    type: "string",
    description: "Video title (untrusted third-party text).",
    required: true,
    untrusted: true,
  },
  {
    name: "url",
    type: "url",
    description: "Public watch URL.",
    required: true,
  },
  {
    name: "channelTitle",
    type: "string",
    description: "Channel name that published the video.",
    required: true,
  },
  {
    name: "publishedAt",
    type: "datetime",
    description: "When the video was published (ISO 8601).",
    required: true,
  },
  {
    name: "description",
    type: "string",
    description:
      "Video description from the public feed (untrusted, truncated to 1000 chars). Transcripts are not available.",
    required: true,
    untrusted: true,
  },
  {
    name: "thumbnail",
    type: "url",
    description: "Thumbnail image URL, or an empty string when the feed has none.",
    required: true,
  },
];

export type YoutubeVideoOutput = {
  videoId: string;
  title: string;
  url: string;
  channelTitle: string;
  publishedAt: string;
  description: string;
  thumbnail: string;
};

export function videoIdFromUrl(url: string): string {
  if (!url) return "";
  try {
    return new URL(url).searchParams.get("v") ?? "";
  } catch {
    return "";
  }
}

export function videoIdFromItem(item: ParsedFeedItem): string {
  if (item.id.startsWith("yt:video:")) return item.id.slice("yt:video:".length);
  return videoIdFromUrl(item.url) || item.id;
}

export function videoOutputFromItem(
  item: ParsedFeedItem,
  channelTitle: string,
): YoutubeVideoOutput {
  const videoId = videoIdFromItem(item);
  return {
    videoId,
    title: item.title,
    url: item.url || (videoId ? `https://www.youtube.com/watch?v=${videoId}` : ""),
    channelTitle,
    publishedAt: item.publishedAt,
    description: item.summary,
    thumbnail: item.mediaThumbnail ?? "",
  };
}

function refString(event: TriggerEvent, key: string): string {
  const value = event.ref[key];
  return typeof value === "string" ? value : "";
}

/** `hydrate` is CPU-only: the poller already put the public fields in `ref`. */
export function hydrateVideo(event: TriggerEvent): YoutubeVideoOutput {
  const videoId =
    refString(event, "videoId") ||
    videoIdFromUrl(refString(event, "url")) ||
    (refString(event, "id").startsWith("yt:video:")
      ? refString(event, "id").slice("yt:video:".length)
      : refString(event, "id"));

  return {
    videoId,
    title: refString(event, "title"),
    url:
      refString(event, "url") ||
      (videoId ? `https://www.youtube.com/watch?v=${videoId}` : ""),
    channelTitle: refString(event, "channelTitle"),
    publishedAt: refString(event, "publishedAt") || event.occurredAt,
    description: refString(event, "description") || refString(event, "summary"),
    thumbnail: refString(event, "thumbnail"),
  };
}

export function includesCaseInsensitive(haystack: string, needle: string): boolean {
  return haystack.toLowerCase().includes(needle.trim().toLowerCase());
}
