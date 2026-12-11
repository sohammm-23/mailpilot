import { z } from "zod";

import type {
  FieldSpec,
  TriggerDef,
  TriggerEvent,
} from "@/lib/workflow/types";

import {
  FEED_ITEM_OUTPUT_FIELDS,
  type FeedItemOutput,
  hydrateFeedItem,
  matchesKeywords,
} from "./shared";

export const newItemConfigSchema = z.object({
  url: z
    .string()
    .min(1)
    .max(2000)
    .describe(
      "Any public RSS or Atom feed URL. `r/india` is shorthand for https://www.reddit.com/r/india/.rss. Literal only.",
    ),
  keywords: z
    .array(z.string().min(1))
    .max(30)
    .optional()
    .describe(
      "Any one of these words/phrases must appear in the title or summary (case-insensitive).",
    ),
});

export type NewItemConfig = z.infer<typeof newItemConfigSchema>;

const newItemConfigFields: FieldSpec[] = [
  {
    name: "url",
    type: "string",
    description:
      "Public RSS/Atom feed URL, or `r/<subreddit>` for Reddit's public .rss feed. Literal only.",
    required: true,
    literalOnly: true,
  },
  {
    name: "keywords",
    type: "string[]",
    description:
      "Any one of these words/phrases must appear in the title or summary (case-insensitive).",
  },
];

function refString(event: TriggerEvent, key: string): string {
  const value = event.ref[key];
  return typeof value === "string" ? value : "";
}

export const newItemTrigger: TriggerDef<NewItemConfig, FeedItemOutput> = {
  type: "feeds.new_item",
  title: "New item in an RSS/Atom feed",
  description:
    "Starts when a public RSS or Atom feed publishes a new item. Works with blogs, news sites, podcasts and Reddit (use `r/india` for the public .rss feed). Feeds are polled every 10 minutes.",
  configSchema: newItemConfigSchema,
  configFields: newItemConfigFields,
  outputFields: FEED_ITEM_OUTPUT_FIELDS,
  examples: [
    "when a new post appears on Hacker News, notify me",
    "when r/india has a post about Bengaluru, summarise it",
  ],
  matches(config, event) {
    if (!config.keywords || config.keywords.length === 0) return true;
    return matchesKeywords(
      config.keywords,
      refString(event, "title"),
      refString(event, "summary"),
    );
  },
  async hydrate(event) {
    return hydrateFeedItem(event);
  },
};

export const feedsTriggers: TriggerDef[] = [newItemTrigger];
