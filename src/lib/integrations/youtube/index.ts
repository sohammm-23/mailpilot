import type { Integration } from "@/lib/workflow/types";

import { latestVideosAction } from "./actions";
import { youtubeTriggers } from "./triggers";

/**
 * YouTube integration (id `youtube`, no account connection).
 *
 * Everything is read from YouTube's PUBLIC channel/playlist RSS feeds. Video
 * descriptions are untrusted third-party text. Channel handles are resolved by
 * reading the public channel page, so that step can break when YouTube changes
 * its markup — users can always paste the UC… channel id instead.
 */
export const youtubeIntegration: Integration = {
  id: "youtube",
  title: "YouTube",
  description:
    "Watch public YouTube channels and playlists for new videos, and fetch a channel's latest uploads for digests. Works without a YouTube account. Video transcripts are not available; summaries use the title and description only.",
  connection: "none",
  triggers: youtubeTriggers,
  actions: [latestVideosAction],
  limitations: [
    "Can't download videos, post comments, like, or read your watch history/subscriptions (no YouTube account access)",
    "Video transcripts are not available — ai.summarize works from the title and description only.",
    "Handles are resolved by reading a public YouTube channel page; if YouTube changes its markup, paste the UC… channel id instead.",
    "Polls public feeds at most every 10 minutes.",
  ],
};
