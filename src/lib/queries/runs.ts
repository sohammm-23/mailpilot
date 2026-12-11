import { and, desc, eq } from "drizzle-orm";

import type { Database } from "@/lib/db";
import { automations, workflowRuns } from "@/lib/db/schema";
import type { StepRunRecord, StepRunStatus } from "@/lib/workflow/types";

/**
 * Workflow-run history for the Activity → Runs tab.
 *
 * Step records are stored as JSON, so they are re-validated on read. Raw step
 * outputs are deliberately dropped here: they may contain email text and the UI
 * only needs the summary/error.
 */

export const RUNS_PAGE_SIZE = 20;

export type WorkflowRunStatus = typeof workflowRuns.$inferSelect.status;
export type WorkflowRunMode = typeof workflowRuns.$inferSelect.mode;

export type WorkflowRunEntry = {
  id: string;
  automationName: string | null;
  triggerType: string;
  status: WorkflowRunStatus;
  mode: WorkflowRunMode;
  error: string | null;
  createdAt: Date;
  steps: StepRunRecord[];
};

export type ListRunsOptions = {
  pageSize?: number;
};

export type WorkflowRunsPage = {
  runs: WorkflowRunEntry[];
  pageSize: number;
  hasMore: boolean;
};

const STEP_STATUSES: readonly StepRunStatus[] = [
  "done",
  "skipped",
  "stopped",
  "suggested",
  "waiting_approval",
  "failed",
];

function isStepStatus(value: unknown): value is StepRunStatus {
  return (
    typeof value === "string" && STEP_STATUSES.includes(value as StepRunStatus)
  );
}

/** Defensive parser for the `steps` JSON column. Drops outputs. */
export function parseStepRecords(value: unknown): StepRunRecord[] {
  if (!Array.isArray(value)) return [];

  const steps: StepRunRecord[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const record = raw as Record<string, unknown>;
    if (
      typeof record.stepId !== "string" ||
      typeof record.type !== "string" ||
      !isStepStatus(record.status)
    ) {
      continue;
    }
    steps.push({
      stepId: record.stepId,
      type: record.type,
      status: record.status,
      summary: typeof record.summary === "string" ? record.summary : "",
      output: null,
      ...(typeof record.error === "string" && record.error.length > 0
        ? { error: record.error }
        : {}),
      ...(typeof record.actionLogId === "string"
        ? { actionLogId: record.actionLogId }
        : {}),
    });
  }
  return steps;
}

type RunRow = {
  id: string;
  automationName: string | null;
  triggerType: string;
  status: WorkflowRunStatus;
  mode: WorkflowRunMode;
  error: string | null;
  createdAt: Date;
  steps: unknown;
};

function mapRun(row: RunRow): WorkflowRunEntry {
  return {
    id: row.id,
    automationName: row.automationName,
    triggerType: row.triggerType,
    status: row.status,
    mode: row.mode,
    error: row.error,
    createdAt: row.createdAt,
    steps: parseStepRecords(row.steps),
  };
}

/** Newest runs first, scoped to the signed-in user. */
export async function listWorkflowRuns(
  db: Database,
  userId: string,
  options: ListRunsOptions = {},
): Promise<WorkflowRunsPage> {
  const pageSize = options.pageSize ?? RUNS_PAGE_SIZE;

  const rows = await db
    .select({
      id: workflowRuns.id,
      automationName: automations.name,
      triggerType: workflowRuns.trigger_type,
      status: workflowRuns.status,
      mode: workflowRuns.mode,
      error: workflowRuns.error,
      createdAt: workflowRuns.created_at,
      steps: workflowRuns.steps,
    })
    .from(workflowRuns)
    // Joining on the owner too means a malformed automation id can never leak
    // another user's automation name.
    .leftJoin(
      automations,
      and(
        eq(workflowRuns.automation_id, automations.id),
        eq(automations.user_id, userId),
      ),
    )
    .where(eq(workflowRuns.user_id, userId))
    .orderBy(desc(workflowRuns.created_at))
    .limit(pageSize + 1);

  const hasMore = rows.length > pageSize;
  const pageRows = hasMore ? rows.slice(0, pageSize) : rows;

  return {
    runs: pageRows.map(mapRun),
    pageSize,
    hasMore,
  };
}
