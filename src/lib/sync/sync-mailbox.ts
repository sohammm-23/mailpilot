import type { gmail_v1 } from "googleapis";

import {
  HistoryTooOldError,
  getMessage,
  getProfileHistoryId,
  listHistoryAdded,
} from "@/lib/google/gmail";
import type { TriggerEvent } from "@/lib/workflow/types";

/** Persisted metadata retention, per the project security rules. */
export const MESSAGE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Messages carrying any of these labels are never stored or acted upon:
 * sent mail, drafts, spam and trashed mail are not "new inbound mail".
 */
export const EXCLUDED_LABEL_IDS = new Set(["SENT", "DRAFT", "SPAM", "TRASH"]);

/**
 * The metadata row written to `messages`. Deliberately has no `bodyText`:
 * bodies are held only in memory for evaluation and never persisted.
 */
export type PersistedMessage = {
  userId: string;
  gmailId: string;
  threadId: string;
  fromAddress: string;
  toAddress: string;
  subject: string;
  snippet: string;
  labelIds: string[];
  hasAttachment: boolean;
  receivedAt: Date;
  expiresAt: Date;
};

export type SyncLogger = {
  warn(message: string, context?: Record<string, unknown>): void;
};

export type SyncMailboxDeps = {
  gmail: gmail_v1.Gmail;
  /** Stored `google_accounts.gmail_history_id`, or null on first sync. */
  getHistoryId(userId: string): Promise<string | null>;
  /** Persist the new history id and `last_synced_at` together. */
  saveSyncState(
    userId: string,
    state: { historyId: string; syncedAt: Date },
  ): Promise<void>;
  upsertMessage(message: PersistedMessage): Promise<void>;
  /** Queue one `gmail.new_email` event for dispatch. */
  enqueueEvent(
    event: TriggerEvent,
    options: { singletonKey: string },
  ): Promise<void>;
  now?(): Date;
  logger?: SyncLogger;
};

export type SyncMailboxResult = {
  /** Messages stored and queued for evaluation. */
  processed: number;
  /** New inbound messages skipped because of label (SPAM/TRASH/etc). */
  skipped: number;
  /** Messages that could not be fetched (for example deleted mid-sync). */
  failed: number;
  /** History id now stored for the account. */
  historyId: string;
};

const defaultLogger: SyncLogger = {
  warn(message, context) {
    console.warn(`[sync-mailbox] ${message}`, context ?? {});
  },
};

function buildPersistedMessage(
  userId: string,
  gmailId: string,
  facts: Awaited<ReturnType<typeof getMessage>>,
  now: Date,
): PersistedMessage {
  return {
    userId,
    gmailId: facts.gmailId || gmailId,
    threadId: facts.threadId,
    fromAddress: facts.fromAddress,
    toAddress: facts.to,
    subject: facts.subject,
    snippet: facts.snippet,
    labelIds: facts.labelIds,
    hasAttachment: facts.hasAttachment,
    receivedAt: facts.receivedAt,
    expiresAt: new Date(now.getTime() + MESSAGE_TTL_MS),
  };
}

/**
 * Incremental Gmail sync for one user.
 *
 * - First sync (no stored history id): record the current history id and
 *   deliberately skip the existing backlog — we never act on old mail.
 * - Later syncs: fetch messages added since the stored history id, persist
 *   metadata only, and enqueue one `gmail.new_email` trigger event per message
 *   (dispatch fans out to search/attachment triggers).
 * - If Gmail reports the history id is too old (404), reset to the current
 *   history id and skip the backlog again.
 */
export async function syncMailbox(
  userId: string,
  deps: SyncMailboxDeps,
): Promise<SyncMailboxResult> {
  const now = deps.now?.() ?? new Date();
  const logger = deps.logger ?? defaultLogger;

  const storedHistoryId = await deps.getHistoryId(userId);

  if (!storedHistoryId) {
    const historyId = await getProfileHistoryId(deps.gmail);
    await deps.saveSyncState(userId, { historyId, syncedAt: now });
    logger.warn(
      "first sync: stored historyId without processing the existing backlog",
      { userId, historyId },
    );
    return { processed: 0, skipped: 0, failed: 0, historyId };
  }

  let history: { messageIds: string[]; newHistoryId: string };
  try {
    history = await listHistoryAdded(deps.gmail, storedHistoryId);
  } catch (error) {
    if (error instanceof HistoryTooOldError) {
      const historyId = await getProfileHistoryId(deps.gmail);
      await deps.saveSyncState(userId, { historyId, syncedAt: now });
      logger.warn(
        "historyId too old: reset to current historyId without processing the backlog",
        { userId, historyId },
      );
      return { processed: 0, skipped: 0, failed: 0, historyId };
    }
    throw error;
  }

  let processed = 0;
  let skipped = 0;
  let failed = 0;

  // `listHistoryAdded` already de-duplicates within the run; the singleton key
  // and the (user_id, gmail_id) primary key protect against cross-run repeats.
  for (const messageId of history.messageIds) {
    let facts: Awaited<ReturnType<typeof getMessage>>;
    try {
      facts = await getMessage(deps.gmail, messageId);
    } catch (error) {
      failed += 1;
      logger.warn("failed to fetch message", {
        userId,
        messageId,
        error: error instanceof Error ? error.message : String(error),
      });
      continue;
    }

    if (facts.labelIds.some((label) => EXCLUDED_LABEL_IDS.has(label))) {
      skipped += 1;
      continue;
    }

    const message = buildPersistedMessage(userId, messageId, facts, now);
    await deps.upsertMessage(message);
    const event: TriggerEvent = {
      userId,
      triggerType: "gmail.new_email",
      eventId: message.gmailId,
      ref: { gmailId: message.gmailId },
      occurredAt: message.receivedAt.toISOString(),
    };
    await deps.enqueueEvent(event, {
      singletonKey: `${userId}:${message.gmailId}`,
    });
    processed += 1;
  }

  await deps.saveSyncState(userId, {
    historyId: history.newHistoryId,
    syncedAt: now,
  });

  return {
    processed,
    skipped,
    failed,
    historyId: history.newHistoryId,
  };
}
