import type { Job, PgBoss } from "pg-boss";
import { z } from "zod";

import { JOBS } from "../../lib/queue";

export const processMessageJobData = z.object({
  userId: z.string().min(1),
  gmailId: z.string().min(1),
});

/**
 * STUB: evaluates the message against the user's automations. The rule engine
 * (M2) is being built separately; this only proves the job wiring works.
 */
export async function registerProcessMessageJob(boss: PgBoss): Promise<void> {
  await boss.work<unknown>(JOBS.PROCESS_MESSAGE, async (jobs: Job<unknown>[]) => {
    for (const job of jobs) {
      const parsed = processMessageJobData.safeParse(job.data);
      if (!parsed.success) {
        console.warn(
          `[process-message] ignoring invalid job data: ${z.prettifyError(parsed.error)}`,
        );
        continue;
      }

      console.log(`process-message ${parsed.data.gmailId}`);
    }
  });

  console.log(`[worker] registered ${JOBS.PROCESS_MESSAGE} (stub)`);
}
