import { PgBoss } from "pg-boss";

import { getEnv } from "@/lib/env";

/** Every job name used by the worker. Keep in sync with `src/worker/index.ts`. */
export const JOBS = {
  SYNC_MAILBOX: "sync-mailbox",
  PROCESS_MESSAGE: "process-message",
  RENEW_GMAIL_WATCH: "renew-gmail-watch",
  DAILY_BRIEFING: "daily-briefing",
  CHECK_FOLLOWUPS: "check-followups",
  CLEANUP: "cleanup",
} as const;

export type JobName = (typeof JOBS)[keyof typeof JOBS];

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
