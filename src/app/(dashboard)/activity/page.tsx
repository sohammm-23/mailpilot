import Link from "next/link";

import {
  formatDateTime,
  formatRelativeTime,
} from "@/app/(dashboard)/_lib/format";
import { ActivityFilters } from "@/components/activity/activity-filters";
import { RunsList } from "@/components/activity/runs-list";
import { toWorkflowRunView } from "@/components/activity/run-display";
import { StatusBadge } from "@/components/activity/status-badge";
import { UndoButton } from "@/components/activity/undo-button";
import { describeStoredAction } from "@/components/action-log-display";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { getDb } from "@/lib/db";
import {
  listActivity,
  type ActionStatus,
  type ActivityEntry,
} from "@/lib/queries/activity";
import { listWorkflowRuns } from "@/lib/queries/runs";
import { requireUser } from "@/lib/session";
import { getRegistry } from "@/lib/workflow/app";
import type { WorkflowRegistry } from "@/lib/workflow/registry";

import {
  firstSearchParam,
  parseActivityFilters,
  parseActivityTab,
  type ActivityTab,
} from "./schema";

export const instant = false;

type ActivityPageProps = {
  searchParams: Promise<{
    status?: string | string[];
    page?: string | string[];
    tab?: string | string[];
  }>;
};

function pageHref(status: ActionStatus | undefined, page: number): string {
  const params = new URLSearchParams();
  if (status) params.set("status", status);
  if (page > 0) params.set("page", String(page));
  const query = params.toString();
  return query ? `/activity?${query}` : "/activity";
}

function humanizeActionType(type: string): string {
  return type.replace(/[._]+/g, " ").trim() || type;
}

/** v1 rows keep their action description; v2 rows show the step's title. */
function actionLabel(
  entry: ActivityEntry,
  registry: WorkflowRegistry,
): string {
  if (!entry.workflowRunId) {
    return describeStoredAction(entry.action, entry.params);
  }
  try {
    return registry.getAction(entry.action).title;
  } catch {
    return humanizeActionType(entry.action);
  }
}

function canUndo(entry: ActivityEntry, registry: WorkflowRegistry): boolean {
  if (entry.status !== "done") return false;
  if (!entry.workflowRunId) return true;
  if (!entry.hasUndoPayload) return false;
  try {
    return registry.getAction(entry.action).undoable;
  } catch {
    return false;
  }
}

function TabLink({
  tab,
  current,
  children,
}: {
  tab: ActivityTab;
  current: ActivityTab;
  children: React.ReactNode;
}) {
  const active = tab === current;
  return (
    <Link
      href={tab === "runs" ? "/activity?tab=runs" : "/activity"}
      aria-current={active ? "page" : undefined}
      className={
        active
          ? "flex min-h-11 items-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground"
          : "flex min-h-11 items-center rounded-md px-3 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
      }
    >
      {children}
    </Link>
  );
}

export default async function ActivityPage({
  searchParams,
}: ActivityPageProps) {
  const user = await requireUser();
  const params = await searchParams;
  const tab = parseActivityTab(params.tab);
  const filters = parseActivityFilters({
    status: firstSearchParam(params.status),
    page: firstSearchParam(params.page),
  });
  const registry = getRegistry();
  const db = getDb();

  const actionsResult =
    tab === "actions"
      ? await listActivity(db, user.id, {
          status: filters.status,
          page: filters.page,
        })
      : null;
  const runsResult =
    tab === "runs" ? await listWorkflowRuns(db, user.id) : null;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Activity</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Every action mailpilot takes, with the reason it took it and an undo
            button — plus a history of workflow runs.
          </p>
        </div>
        {tab === "actions" ? (
          <ActivityFilters status={filters.status} />
        ) : null}
      </div>

      <nav
        aria-label="Activity view"
        className="inline-flex w-fit gap-1 rounded-lg border border-border/70 bg-muted/40 p-1"
      >
        <TabLink tab="actions" current={tab}>
          Actions
        </TabLink>
        <TabLink tab="runs" current={tab}>
          Runs
        </TabLink>
      </nav>

      {actionsResult ? (
        <>
          <Card>
            <CardContent className="p-0">
              {actionsResult.entries.length === 0 ? (
                <div className="flex flex-col items-center gap-1 px-4 py-12 text-center">
                  <p className="text-sm font-medium">
                    {filters.status
                      ? `No ${filters.status} actions`
                      : "Nothing here yet"}
                  </p>
                  <p className="max-w-sm text-sm text-muted-foreground">
                    {filters.status
                      ? "Try a different status filter."
                      : "Once an automation matches an event, every action it takes shows up here with an undo button."}
                  </p>
                </div>
              ) : (
                <ul className="flex flex-col divide-y divide-border/70">
                  {actionsResult.entries.map((entry) => {
                    const undoable = canUndo(entry, registry);
                    return (
                      <li
                        key={entry.id}
                        className="flex flex-col gap-2 px-4 py-3.5"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="flex min-w-0 flex-col gap-0.5">
                            <span className="truncate text-sm font-medium">
                              {entry.automationName ?? (
                                <span className="text-muted-foreground">
                                  Deleted automation
                                </span>
                              )}
                            </span>
                            <span className="text-sm text-muted-foreground">
                              {actionLabel(entry, registry)}
                              {entry.workflowRunId && entry.stepId
                                ? ` · ${entry.stepId}`
                                : ""}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <StatusBadge status={entry.status} />
                            <time
                              dateTime={entry.createdAt.toISOString()}
                              title={formatDateTime(entry.createdAt)}
                              className="text-xs text-muted-foreground"
                            >
                              {formatRelativeTime(entry.createdAt)}
                            </time>
                          </div>
                        </div>

                        <p className="text-sm text-muted-foreground">
                          {entry.reason}
                        </p>
                        {entry.status === "failed" && entry.error ? (
                          <p className="text-xs text-destructive">
                            {entry.error}
                          </p>
                        ) : null}

                        {undoable ? (
                          <div>
                            <UndoButton actionLogId={entry.id} />
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>

          {actionsResult.page > 0 || actionsResult.hasMore ? (
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">
                Page {actionsResult.page + 1}
              </span>
              <div className="flex gap-2">
                {actionsResult.page > 0 ? (
                  <Link
                    href={pageHref(filters.status, actionsResult.page - 1)}
                    className={buttonVariants({ variant: "outline", size: "sm" })}
                  >
                    Previous
                  </Link>
                ) : null}
                {actionsResult.hasMore ? (
                  <Link
                    href={pageHref(filters.status, actionsResult.page + 1)}
                    className={buttonVariants({ variant: "outline", size: "sm" })}
                  >
                    Next
                  </Link>
                ) : null}
              </div>
            </div>
          ) : null}
        </>
      ) : null}

      {runsResult ? (
        <div className="flex flex-col gap-3">
          <RunsList
            runs={runsResult.runs.map((run) =>
              toWorkflowRunView(run, registry),
            )}
          />
          {runsResult.hasMore ? (
            <p className="text-xs text-muted-foreground">
              Showing the {runsResult.pageSize} most recent runs.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
