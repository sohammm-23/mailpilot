/**
 * `feeds-scan`: poll public YouTube/RSS feeds every 10 minutes and emit
 * `TriggerEvent`s for genuinely new items.
 *
 * Why a scan job: YouTube and RSS have no webhooks and no account connection.
 * The public feeds are fetched once per distinct URL per tick (deduplicated
 * across automations and users), validated by the SSRF-safe fetcher, and
 * compared against a per-user watermark in `scan_state`:
 *
 *   key   = `feed:<sha1(feedUrl)>`
 *   value = { seen: string[] (last 200), etag, lastModified, lastPolledAt }
 *
 * The FIRST scan of a feed only records the watermark — it never fires for the
 * existing backlog. ETag/Last-Modified are sent on later polls; a 304 response
 * is a no-op. New items are dispatched to `dispatch-event`, whose trigger
 * `matches()` applies `titleContains` / `keywords` using the small public
 * fields carried in `ref` (title, summary).
 */
import { createHash } from "node:crypto";

import { and, eq, inArray } from "drizzle-orm";
import type { Job, PgBoss } from "pg-boss";

import { db, schema } from "../../lib/db";
import {
  fetchFeed as fetchFeedDefault,
  type FeedFetchResult,
} from "../../lib/feeds/fetch";
import { parseFeed as parseFeedDefault, type ParsedFeed, type ParsedFeedItem } from "../../lib/feeds/parse";
import { normalizeFeedUrl } from "../../lib/integrations/feeds/shared";
import { newItemConfigSchema as feedsNewItemConfigSchema } from "../../lib/integrations/feeds/triggers";
import {
  channelFeedUrl,
  parsePlaylistId,
  playlistFeedUrl,
  resolveChannelId as resolveYoutubeChannelId,
} from "../../lib/integrations/youtube/resolve";
import { videoIdFromItem } from "../../lib/integrations/youtube/shared";
import {
  newPlaylistItemConfigSchema as youtubeNewPlaylistConfigSchema,
  newVideoConfigSchema as youtubeNewVideoConfigSchema,
} from "../../lib/integrations/youtube/triggers";
import { JOBS } from "../../lib/queue";
import { parseStoredWorkflow } from "../../lib/workflow/app";
import type {
  JsonObject,
  TriggerEvent,
  Workflow,
} from "../../lib/workflow/types";

export const FEEDS_SCAN_JOB = "feeds-scan";
export const FEEDS_SCAN_CRON = "*/10 * * * *";
export const FEED_WATERMARK_LIMIT = 200;

export const FEED_SCAN_TRIGGER_TYPES = [
  "youtube.new_video",
  "youtube.new_playlist_item",
  "feeds.new_item",
] as const;

export type FeedScanAutomation = {
  id: string;
  userId: string;
  triggerType: string;
  workflow: Workflow;
};

export type FeedWatermark = {
  seen: string[];
  etag: string | null;
  lastModified: string | null;
  lastPolledAt: string | null;
};

export type FeedsScanLogger = {
  warn(message: string, context?: Record<string, unknown>): void;
};

export type FeedsScanDeps = {
  loadAutomations(): Promise<FeedScanAutomation[]>;
  resolveChannelId(input: string, userId: string): Promise<string>;
  fetchFeed(
    url: string,
    options?: { etag?: string | null; lastModified?: string | null },
  ): Promise<FeedFetchResult>;
  parseFeed(xml: string): ParsedFeed;
  getWatermark(userId: string, key: string): Promise<FeedWatermark | null>;
  setWatermark(userId: string, key: string, value: FeedWatermark): Promise<void>;
  enqueueEvent(event: TriggerEvent): Promise<void>;
  now?(): Date;
  logger?: FeedsScanLogger;
};

export type FeedsScanResult = {
  feeds: number;
  dispatched: number;
};

type FeedSubscription = {
  automation: FeedScanAutomation;
  url: string;
};

const defaultLogger: FeedsScanLogger = {
  warn(message, context) {
    console.warn(`[feeds-scan] ${message}`, context ?? {});
  },
};

function sha1(value: string): string {
  return createHash("sha1").update(value).digest("hex");
}

/** `scan_state` key for a feed's seen-item watermark. */
export function feedWatermarkKey(url: string): string {
  return `feed:${sha1(url)}`;
}

/** `scan_state` key for a cached channel-handle resolution. */
export function channelResolutionKey(input: string): string {
  return `youtube.channel:${sha1(input)}`;
}

function parseWatermark(
  value: Record<string, unknown> | null | undefined,
): FeedWatermark | null {
  if (!value) return null;

  const seen = Array.isArray(value.seen)
    ? value.seen.filter((item): item is string => typeof item === "string")
    : [];
  const etag = typeof value.etag === "string" ? value.etag : null;
  const lastModified =
    typeof value.lastModified === "string" ? value.lastModified : null;
  const lastPolledAt =
    typeof value.lastPolledAt === "string" ? value.lastPolledAt : null;

  return { seen, etag, lastModified, lastPolledAt };
}

/** Merge ids in feed order, keeping the most recent 200 unique entries. */
export function mergeSeen(previous: string[], current: string[]): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const id of [...previous, ...current]) {
    if (seen.has(id)) continue;
    seen.add(id);
    merged.push(id);
  }
  return merged.slice(-FEED_WATERMARK_LIMIT);
}

// ---------------------------------------------------------------------------
// Default wiring
// ---------------------------------------------------------------------------

async function loadFeedAutomations(): Promise<FeedScanAutomation[]> {
  const rows = await db
    .select({
      id: schema.automations.id,
      userId: schema.automations.user_id,
      triggerType: schema.automations.trigger_type,
      compiledRule: schema.automations.compiled_rule,
    })
    .from(schema.automations)
    .where(
      and(
        eq(schema.automations.enabled, true),
        inArray(schema.automations.trigger_type, [...FEED_SCAN_TRIGGER_TYPES]),
      ),
    );

  const automations: FeedScanAutomation[] = [];
  for (const row of rows) {
    if (!row.triggerType) continue;
    try {
      const workflow = parseStoredWorkflow(row.compiledRule);
      if (workflow.trigger.type !== row.triggerType) continue;
      automations.push({
        id: row.id,
        userId: row.userId,
        triggerType: row.triggerType,
        workflow,
      });
    } catch {
      // A broken rule must not stop the scan for everyone else.
    }
  }
  return automations;
}

async function getWatermark(
  userId: string,
  key: string,
): Promise<FeedWatermark | null> {
  const rows = await db
    .select({ value: schema.scanState.value })
    .from(schema.scanState)
    .where(
      and(
        eq(schema.scanState.user_id, userId),
        eq(schema.scanState.key, key),
      ),
    )
    .limit(1);
  return parseWatermark(rows[0]?.value);
}

async function setWatermark(
  userId: string,
  key: string,
  value: FeedWatermark,
): Promise<void> {
  await db
    .insert(schema.scanState)
    .values({
      user_id: userId,
      key,
      value: { ...value },
    })
    .onConflictDoUpdate({
      target: [schema.scanState.user_id, schema.scanState.key],
      set: { value: { ...value } },
    });
}

async function resolveChannelCached(
  input: string,
  userId: string,
): Promise<string> {
  return resolveYoutubeChannelId(input, {
    cache: {
      async get(canonicalInput) {
        const key = channelResolutionKey(canonicalInput);
        const rows = await db
          .select({ value: schema.scanState.value })
          .from(schema.scanState)
          .where(
            and(
              eq(schema.scanState.user_id, userId),
              eq(schema.scanState.key, key),
            ),
          )
          .limit(1);
        const value = rows[0]?.value;
        return typeof value?.channelId === "string" ? value.channelId : null;
      },
      async set(canonicalInput, channelId) {
        const key = channelResolutionKey(canonicalInput);
        await db
          .insert(schema.scanState)
          .values({
            user_id: userId,
            key,
            value: { channelId, input: canonicalInput },
          })
          .onConflictDoUpdate({
            target: [schema.scanState.user_id, schema.scanState.key],
            set: { value: { channelId, input: canonicalInput } },
          });
      },
    },
  });
}

export function createFeedsScanDeps(
  boss: PgBoss,
  overrides: Partial<FeedsScanDeps> = {},
): FeedsScanDeps {
  return {
    loadAutomations: overrides.loadAutomations ?? loadFeedAutomations,
    resolveChannelId: overrides.resolveChannelId ?? resolveChannelCached,
    fetchFeed:
      overrides.fetchFeed ??
      ((url, options) => fetchFeedDefault(url, options)),
    parseFeed: overrides.parseFeed ?? parseFeedDefault,
    getWatermark: overrides.getWatermark ?? getWatermark,
    setWatermark: overrides.setWatermark ?? setWatermark,
    enqueueEvent:
      overrides.enqueueEvent ??
      (async (event) => {
        await boss.send(JOBS.DISPATCH_EVENT, event, {
          singletonKey: `${event.userId}:${event.triggerType}:${event.eventId}`,
        });
      }),
    now: overrides.now,
    logger: overrides.logger,
  };
}

// ---------------------------------------------------------------------------
// Source derivation
// ---------------------------------------------------------------------------

async function sourceUrlFor(
  automation: FeedScanAutomation,
  resolveOnce: (input: string) => Promise<string>,
): Promise<string | null> {
  const config = automation.workflow.trigger.config;

  switch (automation.triggerType) {
    case "youtube.new_video": {
      const parsed = youtubeNewVideoConfigSchema.safeParse(config);
      if (!parsed.success) return null;
      const channelId = await resolveOnce(parsed.data.channel);
      return channelFeedUrl(channelId);
    }
    case "youtube.new_playlist_item": {
      const parsed = youtubeNewPlaylistConfigSchema.safeParse(config);
      if (!parsed.success) return null;
      return playlistFeedUrl(parsePlaylistId(parsed.data.playlist));
    }
    case "feeds.new_item": {
      const parsed = feedsNewItemConfigSchema.safeParse(config);
      if (!parsed.success) return null;
      return normalizeFeedUrl(parsed.data.url);
    }
    default:
      return null;
  }
}

function itemRef(
  item: ParsedFeedItem,
  feedTitle: string,
  youtube: boolean,
): JsonObject {
  const common: JsonObject = {
    id: item.id,
    title: item.title,
    url: item.url,
    author: item.author,
    publishedAt: item.publishedAt,
    summary: item.summary,
    feedTitle,
  };
  if (!youtube) return common;

  return {
    ...common,
    channelTitle: feedTitle,
    description: item.summary,
    videoId: videoIdFromItem(item),
    thumbnail: item.mediaThumbnail ?? "",
  };
}

function eventKey(event: TriggerEvent): string {
  return `${event.userId}\u0000${event.triggerType}\u0000${event.eventId}`;
}

// ---------------------------------------------------------------------------
// Scan
// ---------------------------------------------------------------------------

export async function scanFeeds(deps: FeedsScanDeps): Promise<FeedsScanResult> {
  const logger = deps.logger ?? defaultLogger;
  const now = deps.now?.() ?? new Date();
  const nowIso = now.toISOString();

  const automations = await deps.loadAutomations();
  const resolvedChannels = new Map<string, Promise<string>>();
  const resolveOnce = (userId: string, input: string): Promise<string> => {
    const key = `${userId}\u0000${input}`;
    let pending = resolvedChannels.get(key);
    if (!pending) {
      pending = deps.resolveChannelId(input, userId);
      resolvedChannels.set(key, pending);
    }
    return pending;
  };

  const subscriptions: FeedSubscription[] = [];
  for (const automation of automations) {
    try {
      const url = await sourceUrlFor(automation, (input) =>
        resolveOnce(automation.userId, input),
      );
      if (url) subscriptions.push({ automation, url });
      else {
        logger.warn("skipping a feed automation with an invalid config", {
          automationId: automation.id,
          triggerType: automation.triggerType,
        });
      }
    } catch (error) {
      logger.warn("could not resolve a feed automation", {
        automationId: automation.id,
        triggerType: automation.triggerType,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const byUrl = new Map<string, FeedSubscription[]>();
  for (const subscription of subscriptions) {
    const list = byUrl.get(subscription.url) ?? [];
    list.push(subscription);
    byUrl.set(subscription.url, list);
  }

  const emitted = new Set<string>();
  let dispatched = 0;

  for (const [url, feedSubscriptions] of byUrl) {
    const byUser = new Map<string, FeedSubscription[]>();
    for (const subscription of feedSubscriptions) {
      const list = byUser.get(subscription.automation.userId) ?? [];
      list.push(subscription);
      byUser.set(subscription.automation.userId, list);
    }

    const key = feedWatermarkKey(url);
    const watermarks = new Map<string, FeedWatermark | null>();
    for (const userId of byUser.keys()) {
      try {
        watermarks.set(userId, await deps.getWatermark(userId, key));
      } catch (error) {
        logger.warn("could not read a feed watermark", {
          userId,
          url,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    const known = [...watermarks.values()].filter(
      (watermark): watermark is FeedWatermark => watermark !== null,
    );
    const validators = new Set(
      known.map((watermark) => `${watermark.etag ?? ""}\u0000${watermark.lastModified ?? ""}`),
    );
    // Revalidate only when every user shares the same validator. Using one
    // user's newer ETag for another user's older watermark could hide items.
    const canUseConditional =
      known.length > 0 &&
      known.length === byUser.size &&
      validators.size === 1;
    const representative = known[0];

    let response: FeedFetchResult;
    try {
      response = await deps.fetchFeed(url, {
        etag: canUseConditional ? representative?.etag ?? null : null,
        lastModified: canUseConditional
          ? representative?.lastModified ?? null
          : null,
      });
    } catch (error) {
      logger.warn("could not fetch a feed", {
        url,
        error: error instanceof Error ? error.message : String(error),
      });
      continue;
    }

    if (response.notModified || response.body === null) continue;

    let feed: ParsedFeed;
    try {
      feed = deps.parseFeed(response.body);
    } catch (error) {
      logger.warn("could not parse a feed", {
        url,
        error: error instanceof Error ? error.message : String(error),
      });
      continue;
    }

    for (const [userId, userSubscriptions] of byUser) {
      if (!watermarks.has(userId)) continue; // watermark read failed
      const watermark = watermarks.get(userId) ?? null;
      const firstScan = watermark === null;
      const seen = new Set(watermark?.seen ?? []);

      const triggerTypes = [
        ...new Set(userSubscriptions.map((subscription) => subscription.automation.triggerType)),
      ];

      if (!firstScan) {
        for (const item of feed.items) {
          if (seen.has(item.id)) continue;

          for (const triggerType of triggerTypes) {
            const event: TriggerEvent = {
              userId,
              triggerType,
              eventId: item.id,
              ref: itemRef(item, feed.title, triggerType.startsWith("youtube.")),
              occurredAt: item.publishedAt || nowIso,
            };
            const eventId = eventKey(event);
            if (emitted.has(eventId)) continue;
            emitted.add(eventId);
            await deps.enqueueEvent(event);
            dispatched += 1;
          }
        }
      }

      const merged = mergeSeen(
        watermark?.seen ?? [],
        feed.items.map((item) => item.id),
      );

      try {
        await deps.setWatermark(userId, key, {
          seen: merged,
          etag: response.etag ?? watermark?.etag ?? null,
          lastModified: response.lastModified ?? watermark?.lastModified ?? null,
          lastPolledAt: nowIso,
        });
      } catch (error) {
        logger.warn("could not save a feed watermark", {
          userId,
          url,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  return { feeds: byUrl.size, dispatched };
}

export async function runFeedsScanJob(
  _job: Job<unknown>,
  deps: FeedsScanDeps,
): Promise<void> {
  const result = await scanFeeds(deps);
  if (result.dispatched > 0) {
    console.log(
      `[feeds-scan] feeds=${result.feeds} dispatched=${result.dispatched}`,
    );
  }
}

export async function registerFeedsScanJob(boss: PgBoss): Promise<void> {
  const deps = createFeedsScanDeps(boss);
  // Self-contained registration: the queue must exist before `work()`. Adding
  // FEEDS_SCAN_JOB to the worker's JOBS list also creates it (idempotent).
  await boss.createQueue(FEEDS_SCAN_JOB);
  await boss.work<unknown>(FEEDS_SCAN_JOB, async (jobs: Job<unknown>[]) => {
    for (const job of jobs) {
      await runFeedsScanJob(job, deps);
    }
  });

  await boss.schedule(FEEDS_SCAN_JOB, FEEDS_SCAN_CRON, null, {
    key: FEEDS_SCAN_JOB,
    singletonKey: FEEDS_SCAN_JOB,
  });
  console.log(
    `[worker] registered ${FEEDS_SCAN_JOB}; scheduled every 10 minutes`,
  );
}
