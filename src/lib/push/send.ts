/**
 * Send Web Push notifications to every device a user enabled.
 *
 * The VAPID key pair is optional (see `src/lib/env.ts`); sending without it
 * throws `PushNotConfiguredError` so callers can show "not configured" instead
 * of a generic failure. Expired subscriptions (404/410 from the push service)
 * are deleted, and successful ones get `last_used_at` bumped.
 *
 * Nothing here logs a payload, an endpoint or a key.
 */
import { sendNotification } from "web-push";

import { getPushVapidConfig, type PushVapidConfig } from "@/lib/env";

import type { PushPayload } from "./schema";
import {
  deletePushSubscription,
  listPushSubscriptions,
  touchPushSubscription,
  type PushSubscriptionRow,
} from "./store";

/** Push services reject payloads over 4 KB; stay safely below that. */
export const MAX_PUSH_PAYLOAD_BYTES = 3072;

export const DEFAULT_PUSH_ICON = "/icons/icon-192.png";

export const PUSH_TTL_SECONDS = 60 * 60;

const MAX_TITLE_LENGTH = 120;
const MAX_TAG_LENGTH = 64;

export class PushNotConfiguredError extends Error {
  constructor() {
    super(
      "Push notifications are not configured: set PUSH_VAPID_PUBLIC_KEY, PUSH_VAPID_PRIVATE_KEY and PUSH_VAPID_SUBJECT",
    );
    this.name = "PushNotConfiguredError";
  }
}

export class NoPushDevicesError extends Error {
  constructor() {
    super(
      "No devices with notifications enabled — open Settings → Notifications",
    );
    this.name = "NoPushDevicesError";
  }
}

export type PushMessage = {
  title: string;
  body: string;
  /** Same-origin path or absolute https URL, opened on notification tap. */
  url?: string;
  /** Replaces the previous notification with the same tag on the device. */
  tag?: string;
};

export type PushSendResult = {
  sent: number;
  failed: number;
};

export type PushLogger = {
  warn(message: string, context?: Record<string, unknown>): void;
};

export type PushSenderDeps = {
  listSubscriptions(userId: string): Promise<PushSubscriptionRow[]>;
  deleteSubscription(userId: string, endpoint: string): Promise<void>;
  touchSubscription(userId: string, endpoint: string, at: Date): Promise<void>;
  sendNotification(
    subscription: {
      endpoint: string;
      keys: { p256dh: string; auth: string };
    },
    payload: string,
    options: { TTL: number; vapidDetails: PushVapidConfig },
  ): Promise<unknown>;
  vapidConfig(): PushVapidConfig | null;
  now(): Date;
  logger?: PushLogger;
};

const defaultLogger: PushLogger = {
  warn(message, context) {
    console.warn(`[push] ${message}`, context ?? {});
  },
};

/**
 * Serialize a notification, shrinking the body until the payload fits the
 * 3 KB budget. Titles and tags are already bounded, so the body absorbs the
 * truncation.
 */
export function buildPushPayload(message: PushMessage): string {
  const base: PushPayload = {
    title: message.title.slice(0, MAX_TITLE_LENGTH),
    body: message.body,
    icon: DEFAULT_PUSH_ICON,
  };
  if (message.url !== undefined) base.url = message.url;
  if (message.tag !== undefined) base.tag = message.tag.slice(0, MAX_TAG_LENGTH);

  const build = (body: string): string =>
    JSON.stringify({ ...base, body } satisfies PushPayload);

  let json = build(base.body);
  if (Buffer.byteLength(json, "utf8") <= MAX_PUSH_PAYLOAD_BYTES) return json;

  let body = base.body;
  while (body.length > 0) {
    // Cut at least one character and at most 10% to guarantee progress even
    // for multi-byte text.
    const cut = Math.max(1, Math.ceil(body.length * 0.1));
    body = body.slice(0, Math.max(0, body.length - cut));
    json = build(`${body}…`);
    if (Buffer.byteLength(json, "utf8") <= MAX_PUSH_PAYLOAD_BYTES) return json;
  }

  return build("");
}

/** 404/410 means the subscription is permanently gone. */
export function isGoneSubscriptionError(error: unknown): boolean {
  const statusCode = (error as { statusCode?: unknown } | null)?.statusCode;
  return statusCode === 404 || statusCode === 410;
}

export function createPushSenderDeps(
  overrides: Partial<PushSenderDeps> = {},
): PushSenderDeps {
  return {
    listSubscriptions: overrides.listSubscriptions ?? listPushSubscriptions,
    deleteSubscription:
      overrides.deleteSubscription ??
      (async (userId, endpoint) => {
        await deletePushSubscription(userId, endpoint);
      }),
    touchSubscription:
      overrides.touchSubscription ??
      (async (userId, endpoint, at) => {
        await touchPushSubscription(userId, endpoint, at);
      }),
    sendNotification:
      overrides.sendNotification ??
      ((subscription, payload, options) =>
        sendNotification(subscription, payload, options)),
    vapidConfig: overrides.vapidConfig ?? getPushVapidConfig,
    now: overrides.now ?? (() => new Date()),
    logger: overrides.logger,
  };
}

/**
 * Send one notification to all of `userId`'s devices. Returns counts; callers
 * decide whether zero devices is an error (`push.notify` fails, the test route
 * explains how to enable notifications).
 */
export async function sendPushToUser(
  userId: string,
  message: PushMessage,
  overrides: Partial<PushSenderDeps> = {},
): Promise<PushSendResult> {
  const deps = createPushSenderDeps(overrides);
  const logger = deps.logger ?? defaultLogger;

  const vapid = deps.vapidConfig();
  if (!vapid) throw new PushNotConfiguredError();

  const subscriptions = await deps.listSubscriptions(userId);
  if (subscriptions.length === 0) return { sent: 0, failed: 0 };

  const payload = buildPushPayload(message);
  const now = deps.now();

  let sent = 0;
  let failed = 0;

  await Promise.all(
    subscriptions.map(async (subscription) => {
      try {
        await deps.sendNotification(
          {
            endpoint: subscription.endpoint,
            keys: { p256dh: subscription.p256dh, auth: subscription.auth },
          },
          payload,
          { TTL: PUSH_TTL_SECONDS, vapidDetails: vapid },
        );
        sent += 1;
        await deps.touchSubscription(userId, subscription.endpoint, now);
      } catch (error) {
        failed += 1;
        if (isGoneSubscriptionError(error)) {
          try {
            await deps.deleteSubscription(userId, subscription.endpoint);
          } catch (deleteError) {
            logger.warn("could not delete an expired push subscription", {
              error:
                deleteError instanceof Error
                  ? deleteError.message
                  : String(deleteError),
            });
          }
        } else {
          logger.warn("push delivery failed", {
            statusCode: (error as { statusCode?: unknown } | null)?.statusCode,
          });
        }
      }
    }),
  );

  return { sent, failed };
}
