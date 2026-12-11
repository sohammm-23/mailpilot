import { formatDateTime, formatRelativeTime } from "@/app/(dashboard)/_lib/format";
import { emailLabel, describeStoredAction } from "@/components/action-log-display";
import { ApprovalButtons } from "@/components/approvals/approval-buttons";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Approvals</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Actions waiting for your yes/no before mailpilot touches your inbox.
        </p>
      </div>

      {approvals.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Nothing waiting for you</CardTitle>
            <p className="text-sm text-muted-foreground">
              When an automation in &ldquo;Ask first&rdquo; mode matches an
              email, the proposed action appears here.
            </p>
          </CardHeader>
        </Card>
      ) : (
        <Card>
          <CardContent className="divide-y divide-border/70 p-0">
            {approvals.map((approval) => (
              <div
                key={approval.approvalId}
                className="flex flex-col gap-3 p-4 first:pt-0 last:pb-0"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-col gap-1">
                    <p className="text-sm font-medium">
                      {approvalActionLabel(approval, registry)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {approval.automationName ?? "Deleted automation"}
                      {approval.stepId ? ` · ${approval.stepId}` : ""}
                    </p>
                  </div>
                  <time
                    dateTime={approval.createdAt.toISOString()}
                    title={formatDateTime(approval.createdAt)}
                    className="text-xs text-muted-foreground"
                  >
                    {formatRelativeTime(approval.createdAt)}
                  </time>
                </div>

                <p className="rounded-md border border-border/60 bg-muted/40 px-2.5 py-2 font-mono text-xs text-muted-foreground">
                  {emailLabel(approval.params, approval.gmailId, {
                    from: approval.emailFrom,
                    subject: approval.emailSubject,
                  })}
                </p>

                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-sm text-muted-foreground">
                    <span className="font-medium text-foreground">Why: </span>
                    {approval.reason}
                  </p>
                  <ApprovalButtons actionLogId={approval.actionLogId} />
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
