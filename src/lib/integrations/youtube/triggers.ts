import { z } from "zod";

import type {
  FieldSpec,
  TriggerDef,
  TriggerEvent,
} from "@/lib/workflow/types";

import {
  YOUTUBE_VIDEO_OUTPUT_FIELDS,
  type YoutubeVideoOutput,
  hydrateVideo,
  includesCaseInsensitive,
} from "./shared";
import { parsePlaylistId } from "./resolve";

// ---------------------------------------------------------------------------
// youtube.new_video
// ---------------------------------------------------------------------------

export const newVideoConfigSchema = z.object({
  channel: z
    .string()
    .min(1)
    .max(500)
    .describe(
      "YouTube channel: an @handle, a channel URL, or a UC… channel id. Literal only.",
    ),
  titleContains: z
    .array(z.string().min(1))
    .max(20)
    .optional()
    .describe(
      "Any one of these phrases must appear in the video title (case-insensitive).",
    ),
});

export type NewVideoConfig = z.infer<typeof newVideoConfigSchema>;

const newVideoConfigFields: FieldSpec[] = [
  {
    name: "channel",
    type: "string",
    description:
      "YouTube channel: @handle (e.g. @mkbhd), channel URL, or UC… id. Literal only.",
    required: true,
    literalOnly: true,
  },
  {
    name: "titleContains",
    type: "string[]",
    description:
      "Any one of these phrases must appear in the video title (case-insensitive).",
  },
];

function refString(event: TriggerEvent, key: string): string {
  const value = event.ref[key];
  return typeof value === "string" ? value : "";
}

export const newVideoTrigger: TriggerDef<
  NewVideoConfig,
  YoutubeVideoOutput
> = {
  type: "youtube.new_video",
  title: "New YouTube video",
  description:
    "Starts when a channel publishes a new video. Uses the channel's public RSS feed. Video transcripts are NOT available, so ai.summarize works from the title and description only.",
  configSchema: newVideoConfigSchema,
  configFields: newVideoConfigFields,
  outputFields: YOUTUBE_VIDEO_OUTPUT_FIELDS,
  examples: [
    "when MKBHD posts a new video, summarise it and notify me",
    "when Veritasium uploads a video about space",
  ],
  matches(config, event) {
    const needles = (config.titleContains ?? [])
      .map((needle) => needle.trim())
      .filter(Boolean);
    if (needles.length === 0) return true;
    const title = refString(event, "title");
    return needles.some((needle) => includesCaseInsensitive(title, needle));
  },
  async hydrate(event) {
    return hydrateVideo(event);
  },
};

// ---------------------------------------------------------------------------
// youtube.new_playlist_item
// ---------------------------------------------------------------------------

export const newPlaylistItemConfigSchema = z.object({
  playlist: z
    .string()
    .min(1)
    .max(500)
    .describe(
      "YouTube playlist: a playlist URL or a PL… playlist id. Literal only.",
    ),
});

export type NewPlaylistItemConfig = z.infer<
  typeof newPlaylistItemConfigSchema
>;

const newPlaylistItemConfigFields: FieldSpec[] = [
  {
    name: "playlist",
    type: "string",
    description:
      "YouTube playlist URL (https://youtube.com/playlist?list=PL…) or PL… id. Literal only.",
    required: true,
    literalOnly: true,
  },
];

export const newPlaylistItemTrigger: TriggerDef<
  NewPlaylistItemConfig,
  YoutubeVideoOutput
> = {
  type: "youtube.new_playlist_item",
  title: "New item in a YouTube playlist",
  description:
    "Starts when a video is added to a public YouTube playlist. Uses the playlist's public RSS feed. Video transcripts are NOT available, so ai.summarize works from the title and description only.",
  configSchema: newPlaylistItemConfigSchema,
  configFields: newPlaylistItemConfigFields,
  outputFields: YOUTUBE_VIDEO_OUTPUT_FIELDS,
  examples: [
    "when a video is added to my Watch Later playlist, notify me",
    "when my course playlist gets a new video, add it to my notes",
  ],
  matches() {
    return true;
  },
  async hydrate(event) {
    return hydrateVideo(event);
  },
};

/** Validate a playlist reference at compile time (throws on garbage). */
export function normalizePlaylist(input: string): string {
  return parsePlaylistId(input);
}

export const youtubeTriggers: TriggerDef[] = [
  newVideoTrigger,
  newPlaylistItemTrigger,
];
