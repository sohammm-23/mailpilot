import { PgBoss, type QueueOptions } from "pg-boss";

import { getEnv } from "@/lib/env";

/** Every job name used by the worker. Keep in sync with `src/worker/index.ts`. */
export const JOBS = {
  SYNC_MAILBOX: "sync-mailbox",
  PROCESS_MESSAGE: "process-message",
  RENEW_GMAIL_WATCH: "renew-gmail-watch",
  DAILY_BRIEFING: "daily-briefing",
  CHECK_FOLLOWUPS: "check-followups",
  CLEANUP: "cleanup",
  /** Event source → per-automation `run-workflow` jobs. */
  DISPATCH_EVENT: "dispatch-event",
  RUN_WORKFLOW: "run-workflow",
  /** Delayed Gmail send: send a draft once its "unsend" window elapses. */
  GMAIL_SEND_DRAFT: "gmail-send-draft",
  /** Periodic Gmail/Calendar scanners. */
  SCAN_EVENTS: "scan-events",
} as const;

export type JobName = (typeof JOBS)[keyof typeof JOBS];

/**
 * `process-message` retries transient failures (LLM rate limits, Gmail/API
 * hiccups) five times with exponential backoff starting at 60s. Confirmed
 * against `pg-boss` 12 `QueueOptions` (dist/types.d.ts).
 */
export const PROCESS_MESSAGE_QUEUE_OPTIONS = {
  retryLimit: 5,
  retryDelay: 60,
  retryBackoff: true,
} satisfies QueueOptions;

/** A workflow run can hit the same transient failures, so it retries the same way. */
export const RUN_WORKFLOW_QUEUE_OPTIONS = {
  retryLimit: 5,
  retryDelay: 60,
  retryBackoff: true,
} satisfies QueueOptions;

/** One workflow run per (automation, event); retries reuse the same singleton key. */
export function buildRunWorkflowSingletonKey(
  automationId: string,
  eventId: string,
): string {
  return `${automationId}:${eventId}`;
}

const globalForBoss = globalThis as typeof globalThis & {
  __mailpilotBoss?: Promise<PgBoss>;
};

async function startBoss(): Promise<PgBoss> {
  const boss = new PgBoss(getEnv().DATABASE_URL);
  boss.on("error", (error: Error) => {
    console.error("[queue] pg-boss error:", error);
  });
  await boss.start();
  return boss;
}

/** pg-boss singleton, started once per process. */
export function getBoss(): Promise<PgBoss> {
  if (!globalForBoss.__mailpilotBoss) {
    globalForBoss.__mailpilotBoss = startBoss();
  }
  return globalForBoss.__mailpilotBoss;
}
