import { z } from "zod";

import { fetchFeed } from "@/lib/feeds/fetch";
import { parseFeed } from "@/lib/feeds/parse";
import type { ActionDef, FieldSpec } from "@/lib/workflow/types";

import {
  type FeedItemOutput,
  feedItemOutput,
  matchesKeywords,
  normalizeFeedUrl,
} from "./shared";

export const latestItemsInputSchema = z.object({
  url: z
    .string()
    .min(1)
    .max(2000)
    .describe(
      "Any public RSS or Atom feed URL. `r/india` is shorthand for https://www.reddit.com/r/india/.rss. Literal only.",
    ),
  max: z
    .number()
    .int()
    .min(1)
    .max(20)
    .optional()
    .describe("How many items to return (1–20). Defaults to 5."),
  keywords: z
    .array(z.string().min(1))
    .max(30)
    .optional()
    .describe(
      "Only return items whose title or summary contains any of these phrases (case-insensitive).",
    ),
});

export type LatestItemsInput = z.infer<typeof latestItemsInputSchema>;

export type LatestItemsOutput = { items: FeedItemOutput[] };

const latestItemsInputFields: FieldSpec[] = [
  {
    name: "url",
    type: "string",
    description:
      "Public RSS/Atom feed URL, or `r/<subreddit>` for Reddit. Literal only.",
    required: true,
    literalOnly: true,
  },
  {
    name: "max",
    type: "number",
    description: "How many items to return (1–20). Defaults to 5.",
    required: false,
  },
  {
    name: "keywords",
    type: "string[]",
    description:
      "Only return items whose title or summary contains any of these phrases (case-insensitive).",
  },
];

const latestItemsOutputFields: FieldSpec[] = [
  {
    name: "items",
    type: "object[]",
    description:
      "Feed items, newest first, each with id, title, url, author, publishedAt, summary and feedTitle.",
    required: true,
  },
];

export const latestItemsAction: ActionDef<LatestItemsInput, LatestItemsOutput> = {
  type: "feeds.latest_items",
  title: "Get the latest items from a feed",
  description:
    "Reads a public RSS/Atom feed and returns its latest items without changing anything. Useful for digests. Reddit uses its public .rss endpoint, which is rate-limited — feeds are polled at most every 10 minutes.",
  inputSchema: latestItemsInputSchema,
  inputFields: latestItemsInputFields,
  outputFields: latestItemsOutputFields,
  sideEffect: false,
  undoable: false,
  examples: [
    "summarise the latest 5 posts from my favourite blog",
    "send me r/india posts about Bengaluru every morning",
  ],
  async execute(input) {
    const parsed = latestItemsInputSchema.parse(input);
    const url = normalizeFeedUrl(parsed.url);
    const response = await fetchFeed(url);

    if (response.notModified || response.body === null) {
      throw new Error("The feed returned no content.");
    }

    const feed = parseFeed(response.body);
    const items = feed.items
      .filter((item) =>
        matchesKeywords(parsed.keywords, item.title, item.summary),
      )
      .slice(0, parsed.max ?? 5)
      .map((item) => feedItemOutput(item, feed.title));

    return {
      output: { items },
      summary: `fetched ${items.length} item(s) from ${feed.title || url}`,
    };
  },
};
