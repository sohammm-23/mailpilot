import { and, asc, count, eq, isNull } from "drizzle-orm";

import type { Database } from "@/lib/db";
import { actionLog, approvals, automations, messages } from "@/lib/db/schema";

/**
 * Pending approvals: an `action_log` row in status `pending` whose approval has
 * no decision yet. Both conditions matter — a decision can exist before the
 * status is updated if the Gmail call failed.
 */

export type PendingApproval = {
  approvalId: string;
  actionLogId: string;
  gmailId: string | null;
  action: string;
  params: Record<string, unknown>;
  reason: string;
  createdAt: Date;
  automationName: string | null;
  /** v2: the run + step that paused for approval. */
  workflowRunId: string | null;
  stepId: string | null;
  /** Mailbox metadata when the message has not expired yet. */
  emailFrom: string | null;
  emailSubject: string | null;
};

type PendingApprovalRow = {
  approvalId: string;
  actionLogId: string;
  gmailId: string | null;
  action: string;
  params: Record<string, unknown>;
  reason: string;
  createdAt: Date;
  automationName: string | null;
  workflowRunId: string | null;
  stepId: string | null;
  emailFrom: string | null;
  emailSubject: string | null;
};

function mapApproval(row: PendingApprovalRow): PendingApproval {
  return {
    approvalId: row.approvalId,
    actionLogId: row.actionLogId,
    gmailId: row.gmailId,
    action: row.action,
    params: row.params,
    reason: row.reason,
    createdAt: row.createdAt,
    automationName: row.automationName,
    workflowRunId: row.workflowRunId,
    stepId: row.stepId,
    emailFrom: row.emailFrom,
    emailSubject: row.emailSubject,
  };
}

/** Everything waiting for this user's yes/no, oldest first. */
export async function listPendingApprovals(
  db: Database,
  userId: string,
): Promise<PendingApproval[]> {
  const rows = await db
    .select({
      approvalId: approvals.id,
      actionLogId: actionLog.id,
      gmailId: actionLog.gmail_id,
      action: actionLog.action,
      params: actionLog.params,
      reason: actionLog.reason,
      createdAt: actionLog.created_at,
      automationName: automations.name,
      workflowRunId: actionLog.workflow_run_id,
      stepId: actionLog.step_id,
      emailFrom: messages.from_address,
      emailSubject: messages.subject,
    })
    .from(approvals)
    .innerJoin(actionLog, eq(approvals.action_log_id, actionLog.id))
    .leftJoin(
      automations,
      and(
        eq(actionLog.automation_id, automations.id),
        eq(automations.user_id, userId),
      ),
    )
    .leftJoin(
      messages,
      and(
        eq(messages.user_id, userId),
        eq(messages.gmail_id, actionLog.gmail_id),
      ),
    )
    .where(
      and(
        eq(actionLog.user_id, userId),
        eq(actionLog.status, "pending"),
        isNull(approvals.decision),
      ),
    )
    .orderBy(asc(actionLog.created_at));

  return rows.map(mapApproval);
}

/** Cheap badge count for the dashboard nav. */
export async function countPendingApprovals(
  db: Database,
  userId: string,
): Promise<number> {
  const rows = await db
    .select({ value: count() })
    .from(approvals)
    .innerJoin(actionLog, eq(approvals.action_log_id, actionLog.id))
    .where(
      and(
        eq(actionLog.user_id, userId),
        eq(actionLog.status, "pending"),
        isNull(approvals.decision),
      ),
    );

  return Number(rows[0]?.value ?? 0);
}
