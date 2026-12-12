/**
 * Durable state for Gmail sending safeguards.
 *
 * Nothing here needs a schema change: the daily cap is derived from `action_log`
 * rows (the runner writes one per side-effect step) and the "was this draft
 * actually sent?" marker lives in `scan_state` under
 * `gmail:sent:<actionLogId>`.
 */
import { and, eq, gte, inArray } from "drizzle-orm";

import { getDb, type Database } from "@/lib/db";
import { actionLog, googleAccounts, scanState } from "@/lib/db/schema";

/** Monotonic: queued, failed and undone sends never count against this. */
export const DAILY_SEND_LIMIT = 20;

/** Exact user-facing message for safeguard B (tests assert it verbatim). */
export const DAILY_SEND_LIMIT_MESSAGE = `Daily sending limit reached (${DAILY_SEND_LIMIT}/day)`;

export const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Action types that send an email. `gmail.unsubscribe` only counts when it
 * takes the mailto branch; a one-click HTTP unsubscribe is not a sent email but
 * is harmless to count against the same budget.
 */
export const SENDING_ACTION_TYPES = [
  "gmail.send_email",
  "gmail.reply",
  "gmail.forward",
  "gmail.unsubscribe",
] as const;

export type SendingActionType = (typeof SENDING_ACTION_TYPES)[number];

export function isSendingAction(action: string): action is SendingActionType {
  return (SENDING_ACTION_TYPES as readonly string[]).includes(action);
}

/** Completed sends in the rolling 24h window ending at `now`. */
export async function countSendsInLastDay(
  userId: string,
  now: Date,
  database: Database = getDb(),
): Promise<number> {
  const since = new Date(now.getTime() - DAY_MS);
  const rows = await database
    .select({ id: actionLog.id })
    .from(actionLog)
    .where(
      and(
        eq(actionLog.user_id, userId),
        eq(actionLog.status, "done"),
        inArray(actionLog.action, [...SENDING_ACTION_TYPES]),
        gte(actionLog.created_at, since),
      ),
    );
  return rows.length;
}

/** The connected Gmail address (lower-cased), or null when unknown. */
export async function getConnectedEmail(
  userId: string,
  database: Database = getDb(),
): Promise<string | null> {
  const rows = await database
    .select({ email: googleAccounts.google_email })
    .from(googleAccounts)
    .where(eq(googleAccounts.user_id, userId))
    .limit(1);
  const email = rows[0]?.email;
  return typeof email === "string" && email.length > 0
    ? email.toLowerCase()
    : null;
}

export type SendActionLogRecord = {
  userId: string;
  action: string;
  status: typeof actionLog.$inferSelect.status;
};

/** Read the row a delayed-send job must re-check before sending. */
export async function readSendActionLog(
  actionLogId: string,
  database: Database = getDb(),
): Promise<SendActionLogRecord | null> {
  const rows = await database
    .select({
      userId: actionLog.user_id,
      action: actionLog.action,
      status: actionLog.status,
    })
    .from(actionLog)
    .where(eq(actionLog.id, actionLogId))
    .limit(1);
  return rows[0] ?? null;
}

/** `scan_state` key recording that a delayed draft has been sent. */
export function sentMessageKey(actionLogId: string): string {
  return `gmail:sent:${actionLogId}`;
}

/** Record the Gmail message id after a delayed draft is sent. */
export async function markMessageSent(
  userId: string,
  actionLogId: string,
  sentMessageId: string,
  now: Date,
  database: Database = getDb(),
): Promise<void> {
  const value = { sentMessageId, sentAt: now.toISOString() };
  await database
    .insert(scanState)
    .values({ user_id: userId, key: sentMessageKey(actionLogId), value })
    .onConflictDoUpdate({
      target: [scanState.user_id, scanState.key],
      set: { value },
    });
}

/** The sent Gmail message id for a delayed send, or null while still pending. */
export async function readSentMessageId(
  userId: string,
  actionLogId: string,
  database: Database = getDb(),
): Promise<string | null> {
  const rows = await database
    .select({ value: scanState.value })
    .from(scanState)
    .where(
      and(
        eq(scanState.user_id, userId),
        eq(scanState.key, sentMessageKey(actionLogId)),
      ),
    )
    .limit(1);
  const value = rows[0]?.value?.sentMessageId;
  return typeof value === "string" && value.length > 0 ? value : null;
}
