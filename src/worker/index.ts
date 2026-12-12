import { config } from "dotenv";
import type { Job } from "pg-boss";

import {
  JOBS,
  PROCESS_MESSAGE_QUEUE_OPTIONS,
  RUN_WORKFLOW_QUEUE_OPTIONS,
  getBoss,
} from "../lib/queue";
import { registerDispatchEventJob } from "./jobs/dispatch-event";
import { FEEDS_SCAN_JOB, registerFeedsScanJob } from "./jobs/feeds-scan";
import { registerProcessMessageJob } from "./jobs/process-message";
import { registerRunWorkflowJob } from "./jobs/run-workflow";
import { registerGmailSendDraftJob } from "./jobs/gmail-send-draft";
import { registerMarketsScanJob } from "./jobs/markets-scan";
import { registerScannerJob } from "./jobs/scanners";
import { registerSheetsScanJob } from "./jobs/sheets-scan";
import { SCHEDULE_TICK_JOB, registerScheduleTickJob } from "./jobs/schedule-tick";
import { registerSyncMailboxJob } from "./jobs/sync-mailbox";
import { POLL_ALL_JOB, registerPoller } from "./poller";

// The worker runs outside Next.js, so load local env explicitly. Env access
// inside getBoss() is lazy, so this runs before any connection is made.
config({ path: [".env.local", ".env"], quiet: true });

type JobData = Record<string, unknown>;

function logJob(name: string, job: Job<JobData>): void {
  console.log(
    `[worker] job ${name} id=${job.id} data=${JSON.stringify(job.data ?? {})}`,
  );
}

/** Jobs implemented in later milestones: register a logging placeholder only. */
const PLACEHOLDER_JOBS = [
  JOBS.RENEW_GMAIL_WATCH,
  JOBS.DAILY_BRIEFING,
  JOBS.CHECK_FOLLOWUPS,
  JOBS.CLEANUP,
] as const;

async function main(): Promise<void> {
  const boss = await getBoss();

  const queueNames = [
    ...Object.values(JOBS),
    POLL_ALL_JOB,
    SCHEDULE_TICK_JOB,
    FEEDS_SCAN_JOB,
  ];
  for (const name of queueNames) {
    if (name === JOBS.PROCESS_MESSAGE || name === JOBS.RUN_WORKFLOW) {
      // Retry transient failures (LLM rate limits, API hiccups) with backoff.
      const options =
        name === JOBS.RUN_WORKFLOW
          ? RUN_WORKFLOW_QUEUE_OPTIONS
          : PROCESS_MESSAGE_QUEUE_OPTIONS;
      await boss.createQueue(name, options);
      // createQueue does not alter an existing queue; update it so deployments
      // that already created the queue pick up these retry settings too.
      await boss.updateQueue(name, options);
    } else {
      // createQueue is idempotent; other queues keep their default policies.
      await boss.createQueue(name);
    }
  }

  await registerSyncMailboxJob(boss);
  await registerProcessMessageJob(boss);
  await registerDispatchEventJob(boss);
  await registerRunWorkflowJob(boss);
  await registerScannerJob(boss);
  await registerScheduleTickJob(boss);
  await registerFeedsScanJob(boss);
  await registerSheetsScanJob(boss);
  await registerMarketsScanJob(boss);
  await registerGmailSendDraftJob(boss);
  await registerPoller(boss);

  for (const name of PLACEHOLDER_JOBS) {
    await boss.work<JobData>(name, async (jobs: Job<JobData>[]) => {
      for (const job of jobs) {
        logJob(name, job);
      }
    });
  }

  console.log(
    `[worker] started; listening for jobs: ${queueNames.join(", ")}`,
  );
  console.log(
    `[worker] active handlers: ${JOBS.SYNC_MAILBOX}, ${JOBS.PROCESS_MESSAGE} (forwarding), ${JOBS.DISPATCH_EVENT}, ${JOBS.RUN_WORKFLOW}, ${JOBS.SCAN_EVENTS}, ${SCHEDULE_TICK_JOB}, ${FEEDS_SCAN_JOB}, ${POLL_ALL_JOB}; placeholders: ${PLACEHOLDER_JOBS.join(", ")}`,
  );

  let shuttingDown = false;
  const shutdown = async (signal: NodeJS.Signals) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[worker] received ${signal}, shutting down...`);

    try {
      await boss.stop({ graceful: true, timeout: 5_000 });
      console.log("[worker] stopped");
      process.exit(0);
    } catch (error) {
      console.error("[worker] error during shutdown:", error);
      process.exit(1);
    }
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((error) => {
  console.error("[worker] fatal startup error:", error);
  process.exit(1);
});
