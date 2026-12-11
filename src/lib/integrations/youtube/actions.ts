import { z } from "zod";

import { fetchFeed } from "@/lib/feeds/fetch";
import { parseFeed } from "@/lib/feeds/parse";
import type {
  ActionDef,
  FieldSpec,
} from "@/lib/workflow/types";

import {
  channelFeedUrl,
  resolveChannelId,
} from "./resolve";
import {
  type YoutubeVideoOutput,
  videoOutputFromItem,
} from "./shared";

export const latestVideosInputSchema = z.object({
  channel: z
    .string()
    .min(1)
    .max(500)
    .describe(
      "YouTube channel: an @handle, a channel URL, or a UC… channel id. Literal only.",
    ),
  max: z
    .number()
    .int()
    .min(1)
    .max(10)
    .optional()
    .describe("How many of the latest videos to return (1–10). Defaults to 5."),
});

export type LatestVideosInput = z.infer<typeof latestVideosInputSchema>;

export type LatestVideosOutput = { videos: YoutubeVideoOutput[] };

const latestVideosInputFields: FieldSpec[] = [
  {
    name: "channel",
    type: "string",
    description:
      "YouTube channel: @handle (e.g. @mkbhd), channel URL, or UC… id. Literal only.",
    required: true,
    literalOnly: true,
  },
  {
    name: "max",
    type: "number",
    description: "How many of the latest videos to return (1–10). Defaults to 5.",
    required: false,
  },
];

const latestVideosOutputFields: FieldSpec[] = [
  {
    name: "videos",
    type: "object[]",
    description:
      "Latest videos, newest first, each with videoId, title, url, channelTitle, publishedAt, description and thumbnail.",
    required: true,
  },
];

export const latestVideosAction: ActionDef<
  LatestVideosInput,
  LatestVideosOutput
> = {
  type: "youtube.latest_videos",
  title: "Get a channel's latest videos",
  description:
    "Reads a channel's public feed and returns its latest videos without changing anything. Useful for digests. Transcripts are not available — ai.summarize works from the title and description only.",
  inputSchema: latestVideosInputSchema,
  inputFields: latestVideosInputFields,
  outputFields: latestVideosOutputFields,
  sideEffect: false,
  undoable: false,
  examples: [
    "summarise MKBHD's latest 3 videos every morning",
    "send me the newest videos from my favourite channel",
  ],
  async execute(input) {
    const parsed = latestVideosInputSchema.parse(input);
    const channelId = await resolveChannelId(parsed.channel);
    const response = await fetchFeed(channelFeedUrl(channelId));

    if (response.notModified || response.body === null) {
      throw new Error("YouTube returned no feed for this channel.");
    }

    const feed = parseFeed(response.body);
    const videos = feed.items
      .slice(0, parsed.max ?? 5)
      .map((item) => videoOutputFromItem(item, feed.title));

    return {
      output: { videos },
      summary: `fetched ${videos.length} latest video(s) from ${feed.title || parsed.channel}`,
    };
  },
};
