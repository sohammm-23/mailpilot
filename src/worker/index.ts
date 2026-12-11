import { config } from "dotenv";
import type { Job } from "pg-boss";

import { JOBS, getBoss } from "../lib/queue";

// The worker runs outside Next.js, so load local env explicitly. Env access
// inside getBoss() is lazy, so this runs before any connection is made.
config({ path: [".env.local", ".env"], quiet: true });

type JobData = Record<string, unknown>;

function logJob(name: string, job: Job<JobData>): void {
  console.log(
    `[worker] job ${name} id=${job.id} data=${JSON.stringify(job.data ?? {})}`,
  );
}

async function main(): Promise<void> {
  const boss = await getBoss();

  for (const name of Object.values(JOBS)) {
    // createQueue is idempotent; keep policies at defaults for now.
    await boss.createQueue(name);
    await boss.work<JobData>(name, async (jobs: Job<JobData>[]) => {
      for (const job of jobs) {
        logJob(name, job);
      }
    });
  }

  console.log(
    `[worker] started; listening for jobs: ${Object.values(JOBS).join(", ")}`,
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
