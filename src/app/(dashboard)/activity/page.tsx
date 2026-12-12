import Link from "next/link";

import {
  formatDateTime,
  formatRelativeTime,
} from "@/app/(dashboard)/_lib/format";
import { ActivityFilters } from "@/components/activity/activity-filters";
import { ActivityTabs } from "@/components/activity/activity-tabs";
import { RunsList } from "@/components/activity/runs-list";
import { toWorkflowRunView } from "@/components/activity/run-display";
import { StatusBadge } from "@/components/activity/status-badge";
import { UndoButton } from "@/components/activity/undo-button";
import { describeStoredAction } from "@/components/action-log-display";
import { buttonVariants } from "@/components/ui/button";
import { TabsContent } from "@/components/ui/tabs";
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

function clock(date: Date): string {
  return new Intl.DateTimeFormat("en", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

function shortDate(date: Date): string {
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
  }).format(date);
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
    <div className="flex flex-col gap-7">
      <header>
        <h1 className="font-display text-4xl tracking-tight sm:text-5xl">
          Activity
        </h1>
        <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
          Every action mailpilot takes, with the reason it took it. Undo
          anything that changed. The Runs tab shows each run as a route.
        </p>
      </header>

      <ActivityTabs value={tab}>
        <TabsContent value="actions">
          {actionsResult ? (
          <div className="flex flex-col gap-5">
            <div className="flex items-center justify-end">
              <ActivityFilters status={filters.status} />
            </div>

            {actionsResult.entries.length === 0 ? (
              <p className="max-w-xl text-sm text-muted-foreground">
                {filters.status
                  ? `No ${filters.status} actions. Try a different status filter.`
                  : "Nothing here yet. When an automation matches an event, every action it takes shows up here with an undo link."}
              </p>
            ) : (
              <ol className="relative">
                <span
                  aria-hidden
                  className="absolute bottom-3 left-[76px] top-3 w-px bg-hairline"
                />
                {actionsResult.entries.map((entry) => {
                  const undoable = canUndo(entry, registry);
                  return (
                    <li
                      key={entry.id}
                      className="grid grid-cols-[52px_24px_minmax(0,1fr)] gap-3 py-4 first:pt-0"
                    >
                      <time
                        dateTime={entry.createdAt.toISOString()}
                        title={formatDateTime(entry.createdAt)}
                        className="pt-0.5 font-mono text-[11px] tabular text-muted-foreground"
                      >
                        {clock(entry.createdAt)}
                        <span className="block text-[10px] text-muted-foreground/60">
                          {shortDate(entry.createdAt)}
                        </span>
                      </time>
                      <span className="relative z-[1] mt-1.5 justify-self-center">
                        <span
                          aria-hidden
                          className="block size-2 rounded-full border border-hairline bg-surface"
                        />
                      </span>
                      <div className="flex min-w-0 flex-col gap-1.5">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                          <span className="text-sm font-medium">
                            {entry.automationName ?? (
                              <span className="text-muted-foreground">
                                Deleted automation
                              </span>
                            )}
                          </span>
                          <div className="flex flex-wrap items-baseline gap-3">
                            <StatusBadge status={entry.status} />
                            <span
                              className="font-mono text-[10px] text-muted-foreground"
                              title={formatDateTime(entry.createdAt)}
                            >
                              {formatRelativeTime(entry.createdAt)}
                            </span>
                          </div>
                        </div>
                        <p className="text-sm text-muted-foreground">
                          {actionLabel(entry, registry)}
                          {entry.workflowRunId && entry.stepId ? (
                            <span className="ml-2 font-mono text-[10px] text-muted-foreground/70">
                              {entry.stepId}
                            </span>
                          ) : null}
                        </p>
                        <p className="text-sm leading-relaxed text-muted-foreground">
                          {entry.reason}
                        </p>
                        {entry.status === "failed" && entry.error ? (
                          <p className="text-xs text-failed">{entry.error}</p>
                        ) : null}

                        {undoable ? (
                          <div>
                            <UndoButton actionLogId={entry.id} />
                          </div>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}

            {actionsResult.page > 0 || actionsResult.hasMore ? (
              <div className="flex items-center justify-between gap-2 border-t border-hairline pt-4">
                <span className="font-mono text-[11px] text-muted-foreground">
                  Page {actionsResult.page + 1}
                </span>
                <div className="flex gap-2">
                  {actionsResult.page > 0 ? (
                    <Link
                      href={pageHref(filters.status, actionsResult.page - 1)}
                      className={buttonVariants({
                        variant: "outline",
                        size: "sm",
                        className: "h-11 sm:h-7",
                      })}
                    >
                      Previous
                    </Link>
                  ) : null}
                  {actionsResult.hasMore ? (
                    <Link
                      href={pageHref(filters.status, actionsResult.page + 1)}
                      className={buttonVariants({
                        variant: "outline",
                        size: "sm",
                        className: "h-11 sm:h-7",
                      })}
                    >
                      Next
                    </Link>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
          ) : null}
        </TabsContent>

        <TabsContent value="runs">
          <div className="flex flex-col gap-3">
            <RunsList
              runs={(runsResult?.runs ?? []).map((run) =>
                toWorkflowRunView(run, registry),
              )}
            />
            {runsResult?.hasMore ? (
              <p className="border-t border-hairline pt-3 text-xs text-muted-foreground">
                Showing the {runsResult.pageSize} most recent runs.
              </p>
            ) : null}
          </div>
        </TabsContent>
      </ActivityTabs>
    </div>
  );
}
