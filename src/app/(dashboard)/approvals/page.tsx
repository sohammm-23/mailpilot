import { formatDateTime, formatRelativeTime } from "@/app/(dashboard)/_lib/format";
import { emailLabel, describeStoredAction } from "@/components/action-log-display";
import { ApprovalButtons } from "@/components/approvals/approval-buttons";
import { getDb } from "@/lib/db";
import { listPendingApprovals } from "@/lib/queries/approvals";
import { requireUser } from "@/lib/session";
import { getRegistry } from "@/lib/workflow/app";
import type { WorkflowRegistry } from "@/lib/workflow/registry";

export const instant = false;

function humanizeActionType(type: string): string {
  return type.replace(/[._]+/g, " ").trim() || type;
}

/** v1 approvals describe the action; v2 approvals show the step's action. */
function approvalActionLabel(
  approval: { action: string; params: Record<string, unknown>; workflowRunId: string | null },
  registry: WorkflowRegistry,
): string {
  if (!approval.workflowRunId) {
    return describeStoredAction(approval.action, approval.params);
  }
  try {
    return registry.getAction(approval.action).title;
  } catch {
    return humanizeActionType(approval.action);
  }
}

export default async function ApprovalsPage() {
  const user = await requireUser();
  const approvals = await listPendingApprovals(getDb(), user.id);
  const registry = getRegistry();

  return (
    <div className="flex flex-col gap-8">
      <header>
        <h1 className="font-display text-4xl tracking-tight sm:text-5xl">
          Waiting for your approval
        </h1>
        <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
          An automation in Ask first mode proposed these actions. Nothing has
          changed yet.
        </p>
      </header>

      {approvals.length === 0 ? (
        <p className="max-w-xl text-sm text-muted-foreground">
          Nothing waiting. When an automation in Ask first mode matches an
          email, its proposed action appears here.
        </p>
      ) : (
        <div className="flex flex-col">
          {approvals.map((approval) => (
            <article
              key={approval.approvalId}
              className="border-b border-hairline py-6 first:pt-0 last:border-b-0 last:pb-0"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col gap-1">
                  <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-pending">
                    Proposed action
                  </p>
                  <p className="font-display text-xl leading-snug tracking-tight">
                    {approvalActionLabel(approval, registry)}
                  </p>
                  <p className="font-mono text-[10px] text-muted-foreground">
                    {approval.automationName ?? "Deleted automation"}
                    {approval.stepId ? ` · ${approval.stepId}` : ""}
                  </p>
                </div>
                <time
                  dateTime={approval.createdAt.toISOString()}
                  title={formatDateTime(approval.createdAt)}
                  className="font-mono text-[10px] text-muted-foreground"
                >
                  {formatRelativeTime(approval.createdAt)}
                </time>
              </div>

              <p className="mt-4 border-l border-hairline pl-3 font-mono text-[11px] leading-relaxed text-muted-foreground">
                {emailLabel(approval.params, approval.gmailId, {
                  from: approval.emailFrom,
                  subject: approval.emailSubject,
                })}
              </p>

              <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <p className="max-w-xl text-sm leading-relaxed text-muted-foreground">
                  <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-foreground">
                    Why{" "}
                  </span>
                  {approval.reason}
                </p>
                <ApprovalButtons actionLogId={approval.actionLogId} />
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
