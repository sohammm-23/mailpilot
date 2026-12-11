import { and, desc, eq } from "drizzle-orm";

import type { Database } from "@/lib/db";
import { actionLog, automations } from "@/lib/db/schema";

/** One page of the activity log is 50 rows. */
export const ACTIVITY_PAGE_SIZE = 50;

export type ActionStatus = typeof actionLog.$inferSelect.status;

export type ActivityEntry = {
  id: string;
  gmailId: string | null;
  action: string;
  params: Record<string, unknown>;
  reason: string;
  status: ActionStatus;
  error: string | null;
  createdAt: Date;
  automationName: string | null;
  /** v2: the run + step that produced this side effect. */
  workflowRunId: string | null;
  stepId: string | null;
  /** v2 undo is only offered when a payload was persisted. */
  hasUndoPayload: boolean;
};

export type ListActivityOptions = {
  status?: ActionStatus;
  page?: number;
  pageSize?: number;
};

export type ActivityPage = {
  entries: ActivityEntry[];
  page: number;
  pageSize: number;
  hasMore: boolean;
};

type ActivityRow = {
  id: string;
  gmailId: string | null;
  action: string;
  params: Record<string, unknown>;
  reason: string;
  status: ActionStatus;
  error: string | null;
  createdAt: Date;
  automationName: string | null;
  workflowRunId: string | null;
  stepId: string | null;
  undoPayload: Record<string, unknown> | null;
};

function mapEntry(row: ActivityRow): ActivityEntry {
  return {
    id: row.id,
    gmailId: row.gmailId,
    action: row.action,
    params: row.params,
    reason: row.reason,
    status: row.status,
    error: row.error,
    createdAt: row.createdAt,
    automationName: row.automationName,
    workflowRunId: row.workflowRunId,
    stepId: row.stepId,
    hasUndoPayload: row.undoPayload !== null && row.undoPayload !== undefined,
  };
}

/**
 * The user's action log, newest first. Fetches one extra row to tell the page
 * whether a "Next" link should be shown.
 */
export async function listActivity(
  db: Database,
  userId: string,
  options: ListActivityOptions = {},
): Promise<ActivityPage> {
  const pageSize = options.pageSize ?? ACTIVITY_PAGE_SIZE;
  const page = Math.max(0, Math.trunc(options.page ?? 0));

  const where = options.status
    ? and(eq(actionLog.user_id, userId), eq(actionLog.status, options.status))
    : eq(actionLog.user_id, userId);

  const rows = await db
    .select({
      id: actionLog.id,
      gmailId: actionLog.gmail_id,
      action: actionLog.action,
      params: actionLog.params,
      reason: actionLog.reason,
      status: actionLog.status,
      error: actionLog.error,
      createdAt: actionLog.created_at,
      automationName: automations.name,
      workflowRunId: actionLog.workflow_run_id,
      stepId: actionLog.step_id,
      undoPayload: actionLog.undo_payload,
    })
    .from(actionLog)
    // Joining on the owner too means a malformed automation_id can never leak
    // another user's automation name.
    .leftJoin(
      automations,
      and(
        eq(actionLog.automation_id, automations.id),
        eq(automations.user_id, userId),
      ),
    )
    .where(where)
    .orderBy(desc(actionLog.created_at))
    .limit(pageSize + 1)
    .offset(page * pageSize);

  const hasMore = rows.length > pageSize;
  const pageRows = hasMore ? rows.slice(0, pageSize) : rows;

  return {
    entries: pageRows.map(mapEntry),
    page,
    pageSize,
    hasMore,
  };
}
