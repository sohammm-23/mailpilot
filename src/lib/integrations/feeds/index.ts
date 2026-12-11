import type { Integration } from "@/lib/workflow/types";

import { latestItemsAction } from "./actions";
import { feedsTriggers } from "./triggers";

/**
 * Generic RSS/Atom integration (id `feeds`, no account connection).
 *
 * Reddit is supported through its public `.rss` endpoint. Feed contents are
 * untrusted third-party text; URLs are literal-only.
 */
export const feedsIntegration: Integration = {
  id: "feeds",
  title: "RSS / Atom feeds",
  description:
    "Watch any public RSS or Atom feed — blogs, news, podcasts, forums — and Reddit subreddits like `r/india`. Trigger a workflow on new items or fetch the latest items for a digest.",
  connection: "none",
  triggers: feedsTriggers,
  actions: [latestItemsAction],
  limitations: [
    "Reads public feeds only; can't post or comment",
    "Polls each feed at most every 10 minutes; Reddit's public .rss endpoint is rate-limited and may occasionally return 429.",
    "Feeds that require a login or API key are not supported.",
  ],
};
