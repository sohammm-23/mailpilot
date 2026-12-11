/**
 * Validation shared by the push API routes and the `push.notify` action.
 *
 * Notification targets are user-written literals, never templates: an
 * untrusted email must not be able to choose where a notification sends the
 * user. Same-origin paths and absolute https URLs only.
 */
import { z } from "zod";

export const MAX_NOTIFICATION_URL_LENGTH = 2048;

/**
 * True for a same-origin path (`/activity`) or an absolute `https://` URL.
 * Rejects protocol-relative URLs (`//evil.com`) and every other scheme.
 */
export function isAllowedNotificationUrl(value: string): boolean {
  if (value.length === 0 || value.length > MAX_NOTIFICATION_URL_LENGTH) {
    return false;
  }
  if (value.startsWith("/")) {
    // `//host` is protocol-relative, not a path on our own origin.
    return !value.startsWith("//") && !value.startsWith("/\\");
  }
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export const notificationUrlSchema = z
  .string()
  .max(MAX_NOTIFICATION_URL_LENGTH)
  .refine(isAllowedNotificationUrl, {
    message:
      "url must be a path on this site (starting with /) or an absolute https:// URL",
  });

const pushKeysSchema = z.object({
  p256dh: z.string().min(1).max(512),
  auth: z.string().min(1).max(512),
});

/**
 * The JSON a browser's `PushSubscription.toJSON()` produces. `expirationTime`
 * is accepted for compatibility but not stored.
 */
export const pushSubscriptionSchema = z.object({
  endpoint: z
    .string()
    .url()
    .max(2048)
    .refine(
      (value) => {
        try {
          return new URL(value).protocol === "https:";
        } catch {
          return false;
        }
      },
      { message: "endpoint must be an https URL" },
    ),
  keys: pushKeysSchema,
  expirationTime: z.number().nullable().optional(),
});

export type PushSubscriptionInput = z.infer<typeof pushSubscriptionSchema>;

export const unsubscribeSchema = z.object({
  endpoint: z.string().url().max(2048),
});

/** Payload the service worker receives (keep in sync with `public/sw.js`). */
export type PushPayload = {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  icon?: string;
};
