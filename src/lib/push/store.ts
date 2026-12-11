/**
 * Drizzle-backed storage for Web Push subscriptions.
 *
 * Routes call `savePushSubscription` / `deletePushSubscription`; the sender uses
 * `listPushSubscriptions`, `deletePushSubscription` and `touchPushSubscription`.
 */
import { and, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { pushSubscriptions } from "@/lib/db/schema";
import type { PushSubscriptionInput } from "@/lib/push/schema";

export type PushSubscriptionRow = {
  endpoint: string;
  p256dh: string;
  auth: string;
};

export type PushDevice = PushSubscriptionRow & {
  id: string;
  userAgent: string | null;
  createdAt: Date;
  lastUsedAt: Date | null;
};

export type SavePushSubscriptionInput = {
  userId: string;
  subscription: PushSubscriptionInput;
  userAgent?: string | null;
};

/**
 * Insert or refresh a subscription. The endpoint is globally unique, so a
 * device that re-subscribes under a new session moves to the current user.
 */
export async function savePushSubscription(
  input: SavePushSubscriptionInput,
): Promise<void> {
  const { userId, subscription, userAgent } = input;
  await db
    .insert(pushSubscriptions)
    .values({
      user_id: userId,
      endpoint: subscription.endpoint,
      p256dh: subscription.keys.p256dh,
      auth: subscription.keys.auth,
      user_agent: userAgent ?? null,
    })
    .onConflictDoUpdate({
      target: pushSubscriptions.endpoint,
      set: {
        user_id: userId,
        p256dh: subscription.keys.p256dh,
        auth: subscription.keys.auth,
        user_agent: userAgent ?? null,
      },
    });
}

/** Remove one of the user's subscriptions. Returns the number of rows deleted. */
export async function deletePushSubscription(
  userId: string,
  endpoint: string,
): Promise<number> {
  const removed = await db
    .delete(pushSubscriptions)
    .where(
      and(
        eq(pushSubscriptions.user_id, userId),
        eq(pushSubscriptions.endpoint, endpoint),
      ),
    )
    .returning({ id: pushSubscriptions.id });
  return removed.length;
}

export async function listPushSubscriptions(
  userId: string,
): Promise<PushSubscriptionRow[]> {
  return db
    .select({
      endpoint: pushSubscriptions.endpoint,
      p256dh: pushSubscriptions.p256dh,
      auth: pushSubscriptions.auth,
    })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.user_id, userId));
}

export async function listPushDevices(userId: string): Promise<PushDevice[]> {
  return db
    .select({
      id: pushSubscriptions.id,
      endpoint: pushSubscriptions.endpoint,
      p256dh: pushSubscriptions.p256dh,
      auth: pushSubscriptions.auth,
      userAgent: pushSubscriptions.user_agent,
      createdAt: pushSubscriptions.created_at,
      lastUsedAt: pushSubscriptions.last_used_at,
    })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.user_id, userId));
}

/** Record a successful delivery so the settings page can show device freshness. */
export async function touchPushSubscription(
  userId: string,
  endpoint: string,
  at: Date,
): Promise<void> {
  await db
    .update(pushSubscriptions)
    .set({ last_used_at: at })
    .where(
      and(
        eq(pushSubscriptions.user_id, userId),
        eq(pushSubscriptions.endpoint, endpoint),
      ),
    );
}
