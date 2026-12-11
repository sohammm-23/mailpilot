import { eq } from "drizzle-orm";
import { google } from "googleapis";
import type { Job, PgBoss } from "pg-boss";
import { z } from "zod";

import { db, schema } from "../../lib/db";
import { getGoogleClientForUser } from "../../lib/google/oauth";
import { JOBS } from "../../lib/queue";
import {
  type PersistedMessage,
  syncMailbox,
} from "../../lib/sync/sync-mailbox";

export const syncMailboxJobData = z.object({
  userId: z.string().min(1),
});

async function getStoredHistoryId(userId: string): Promise<string | null> {
  const [row] = await db
    .select({ historyId: schema.googleAccounts.gmail_history_id })
    .from(schema.googleAccounts)
    .where(eq(schema.googleAccounts.user_id, userId))
    .limit(1);

  if (!row) {
    throw new Error(`No google_accounts row for user ${userId}`);
  }
  return row.historyId;
}

async function saveSyncState(
  userId: string,
  state: { historyId: string; syncedAt: Date },
): Promise<void> {
  const updated = await db
    .update(schema.googleAccounts)
    .set({
      gmail_history_id: state.historyId,
      last_synced_at: state.syncedAt,
    })
    .where(eq(schema.googleAccounts.user_id, userId))
    .returning({ id: schema.googleAccounts.id });

  if (updated.length === 0) {
    throw new Error(`No google_accounts row for user ${userId}`);
  }
}

async function upsertMessage(message: PersistedMessage): Promise<void> {
  await db
    .insert(schema.messages)
    .values({
      user_id: message.userId,
      gmail_id: message.gmailId,
      thread_id: message.threadId,
      from_address: message.fromAddress,
      to_address: message.toAddress,
      subject: message.subject,
      snippet: message.snippet,
      label_ids: message.labelIds,
      has_attachment: message.hasAttachment,
      received_at: message.receivedAt,
      expires_at: message.expiresAt,
    })
    // Re-syncs refresh metadata/expiry but leave `extracted` untouched.
    .onConflictDoUpdate({
      target: [schema.messages.user_id, schema.messages.gmail_id],
      set: {
        thread_id: message.threadId,
        from_address: message.fromAddress,
        to_address: message.toAddress,
        subject: message.subject,
        snippet: message.snippet,
        label_ids: message.labelIds,
        has_attachment: message.hasAttachment,
        received_at: message.receivedAt,
        expires_at: message.expiresAt,
      },
    });
}

/** Run one `sync-mailbox` job. Exported so it can be exercised in isolation. */
export async function runSyncMailboxJob(
  boss: PgBoss,
  job: Job<unknown>,
): Promise<void> {
  const parsed = syncMailboxJobData.safeParse(job.data);
  if (!parsed.success) {
    throw new Error(
      `Invalid sync-mailbox job data: ${z.prettifyError(parsed.error)}`,
    );
  }

  const { userId } = parsed.data;
  // `getGoogleClientForUser` hands back an authenticated OAuth2 client; the
  // Gmail API wrappers take a fully constructed `gmail_v1.Gmail`.
  const auth = await getGoogleClientForUser(userId);
  const gmail = google.gmail({ version: "v1", auth });

  const result = await syncMailbox(userId, {
    gmail,
    getHistoryId: getStoredHistoryId,
    saveSyncState,
    upsertMessage,
    enqueueProcessMessage: async (data, options) => {
      await boss.send(JOBS.PROCESS_MESSAGE, data, {
        singletonKey: options.singletonKey,
      });
    },
  });

  console.log(
    `[sync-mailbox] user=${userId} historyId=${result.historyId} ` +
      `processed=${result.processed} skipped=${result.skipped} failed=${result.failed}`,
  );
}

/**
 * Register the `sync-mailbox` worker. The per-user singleton key is applied
 * when the job is sent (see the poller), so a user never has two queued syncs.
 */
export async function registerSyncMailboxJob(boss: PgBoss): Promise<void> {
  await boss.work<unknown>(JOBS.SYNC_MAILBOX, async (jobs) => {
    for (const job of jobs) {
      await runSyncMailboxJob(boss, job);
    }
  });
  console.log(`[worker] registered ${JOBS.SYNC_MAILBOX}`);
}
