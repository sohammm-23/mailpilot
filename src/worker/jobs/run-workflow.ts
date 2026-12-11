/**
 * `run-workflow`: execute one stored automation for one trigger event.
 *
 * The job re-loads the automation so an automation disabled or deleted between
 * dispatch and execution never runs, and it verifies the event's user owns the
 * automation. LLM failures are rethrown so pg-boss retries; a missing Google
 * connection is logged and the job completes (retrying cannot fix it).
 */
import { eq } from "drizzle-orm";
import type { Job, PgBoss } from "pg-boss";
import { z } from "zod";

import { db, schema } from "../../lib/db";
import { GoogleNotConnectedError } from "../../lib/google/oauth";
import { JOBS } from "../../lib/queue";
import { parseStoredWorkflow, runForEvent } from "../../lib/workflow/app";
import type {
  RunMode,
  TriggerEvent,
  Workflow,
  WorkflowRunResult,
} from "../../lib/workflow/types";

import { GMAIL_NEW_EMAIL_TRIGGER_TYPES, triggerEventSchema } from "./dispatch-event";

export const runWorkflowJobData = z.object({
  automationId: z.string().min(1),
  event: triggerEventSchema,
});

export type StoredRunAutomation = {
  id: string;
  userId: string;
  version: number;
  mode: RunMode;
  enabled: boolean;
  compiledRule: unknown;
};

export type RunWorkflowLogger = {
  warn(message: string, context?: Record<string, unknown>): void;
};

export type RunWorkflowDeps = {
  loadAutomation(id: string): Promise<StoredRunAutomation | null>;
  /** Injectable for tests; defaults to `runForEvent` with the real engine. */
  run?(automation: {
    id: string;
    userId: string;
    version: number;
    mode: RunMode;
    workflow: Workflow;
  }, event: TriggerEvent): Promise<WorkflowRunResult>;
  logger?: RunWorkflowLogger;
};

const defaultLogger: RunWorkflowLogger = {
  warn(message, context) {
    console.warn(`[run-workflow] ${message}`, context ?? {});
  },
};

async function loadAutomationRow(
  id: string,
): Promise<StoredRunAutomation | null> {
  const rows = await db
    .select({
      id: schema.automations.id,
      userId: schema.automations.user_id,
      version: schema.automations.version,
      mode: schema.automations.mode,
      enabled: schema.automations.enabled,
      compiledRule: schema.automations.compiled_rule,
    })
    .from(schema.automations)
    .where(eq(schema.automations.id, id))
    .limit(1);

  return rows[0] ?? null;
}

/** Run one stored automation. Returns the run result, or null when skipped. */export async function runStoredWorkflow(
  automationId: string,
  event: TriggerEvent,
  deps: RunWorkflowDeps,
): Promise<WorkflowRunResult | null> {
  const logger = deps.logger ?? defaultLogger;

  const automation = await deps.loadAutomation(automationId);
  if (!automation) {
    logger.warn("automation not found; skipping run", { automationId });
    return null;
  }
  if (!automation.enabled) {
    logger.warn("automation is disabled; skipping run", { automationId });
    return null;
  }
  if (automation.userId !== event.userId) {
    logger.warn("event belongs to another user; skipping run", {
      automationId,
      eventUserId: event.userId,
    });
    return null;
  }

  let workflow: ReturnType<typeof parseStoredWorkflow>;
  try {
    workflow = parseStoredWorkflow(automation.compiledRule);
  } catch (error) {
    logger.warn("automation has an invalid stored workflow; skipping run", {
      automationId,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }

  const allowed: readonly string[] =
    event.triggerType === "gmail.new_email"
      ? GMAIL_NEW_EMAIL_TRIGGER_TYPES
      : [event.triggerType];
  if (!allowed.includes(workflow.trigger.type)) {
    logger.warn("workflow trigger does not match the event; skipping run", {
      automationId,
      workflowTrigger: workflow.trigger.type,
      eventTrigger: event.triggerType,
    });
    return null;
  }

  const run = deps.run ?? runForEvent;

  try {
    return await run(
      {
        id: automation.id,
        userId: automation.userId,
        version: automation.version,
        mode: automation.mode,
        workflow,
      },
      event,
    );
  } catch (error) {
    if (error instanceof GoogleNotConnectedError) {
      logger.warn("Google account is not connected; completing without running", {
        automationId,
        eventId: event.eventId,
      });
      return null;
    }
    // LLM errors and anything unexpected propagate so pg-boss retries.
    throw error;
  }
}

/** Run one `run-workflow` job. Exported for focused tests. */
export async function runRunWorkflowJob(
  job: Job<unknown>,
  deps: RunWorkflowDeps,
): Promise<void> {
  const parsed = runWorkflowJobData.safeParse(job.data);
  if (!parsed.success) {
    (deps.logger ?? defaultLogger).warn("ignoring invalid job data", {
      error: z.prettifyError(parsed.error),
    });
    return;
  }

  const event: TriggerEvent = {
    ...parsed.data.event,
    ref: parsed.data.event.ref as TriggerEvent["ref"],
  };
  await runStoredWorkflow(parsed.data.automationId, event, deps);
}

export async function registerRunWorkflowJob(boss: PgBoss): Promise<void> {
  const deps: RunWorkflowDeps = { loadAutomation: loadAutomationRow };
  await boss.work<unknown>(JOBS.RUN_WORKFLOW, async (jobs: Job<unknown>[]) => {
    for (const job of jobs) {
      await runRunWorkflowJob(job, deps);
    }
  });
  console.log(`[worker] registered ${JOBS.RUN_WORKFLOW}`);
}
