import type { PgBoss } from "pg-boss";

import { db, schema } from "../lib/db";
import { JOBS } from "../lib/queue";

/**
 * Local/dev replacement for Gmail Pub/Sub push (M6): once a minute, queue a
 * `sync-mailbox` job for every connected Google account. The per-user
 * singleton key means a user never has two syncs queued at once.
 */
export const POLL_ALL_JOB = "poll-all";

const EVERY_MINUTE = "* * * * *";

/** Enqueue a sync for every user with a `google_accounts` row. */
export async function enqueueSyncsForAllUsers(boss: PgBoss): Promise<number> {
  const accounts = await db
    .select({ userId: schema.googleAccounts.user_id })
    .from(schema.googleAccounts);

  for (const account of accounts) {
    await boss.send(
      JOBS.SYNC_MAILBOX,
      { userId: account.userId },
      { singletonKey: account.userId },
    );
  }

  return accounts.length;
}

/**
 * Register the poll-all worker and (outside production) schedule it every
 * minute. Production relies on Gmail Pub/Sub push instead of polling.
 */
export async function registerPoller(boss: PgBoss): Promise<void> {
  await boss.work(POLL_ALL_JOB, async () => {
    const queued = await enqueueSyncsForAllUsers(boss);
    console.log(`[poller] queued ${queued} mailbox sync(s)`);
  });
  console.log(`[worker] registered ${POLL_ALL_JOB}`);

  if (process.env.NODE_ENV === "production") {
    console.log(
      `[poller] ${POLL_ALL_JOB} schedule disabled in production (expects Gmail Pub/Sub push)`,
    );
    return;
  }

  await boss.schedule(POLL_ALL_JOB, EVERY_MINUTE, null, {
    key: POLL_ALL_JOB,
    singletonKey: POLL_ALL_JOB,
  });
  console.log(`[poller] scheduled ${POLL_ALL_JOB} every minute`);
}
