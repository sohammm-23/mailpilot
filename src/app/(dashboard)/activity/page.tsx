import Link from "next/link";

import { formatDateTime, formatRelativeTime } from "@/app/(dashboard)/_lib/format";
import { ActivityFilters } from "@/components/activity/activity-filters";
import { StatusBadge } from "@/components/activity/status-badge";
import { UndoButton } from "@/components/activity/undo-button";
import { describeStoredAction } from "@/components/action-log-display";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { listActivity, type ActionStatus } from "@/lib/queries/activity";
import { requireUser } from "@/lib/session";

import { parseActivityFilters } from "./schema";

export const instant = false;

type ActivityPageProps = {
  searchParams: Promise<{ status?: string; page?: string }>;
};

function pageHref(status: ActionStatus | undefined, page: number): string {
  const params = new URLSearchParams();
  if (status) params.set("status", status);
  if (page > 0) params.set("page", String(page));
  const query = params.toString();
  return query ? `/activity?${query}` : "/activity";
}

export default async function ActivityPage({
  searchParams,
}: ActivityPageProps) {
  const user = await requireUser();
  const params = await searchParams;
  const filters = parseActivityFilters(params);
  const result = await listActivity(getDb(), user.id, {
    status: filters.status,
    page: filters.page,
  });

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Activity</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Every action mailpilot takes, with the reason it took it and an undo
            button.
          </p>
        </div>
        <ActivityFilters status={filters.status} />
      </div>

      <Card>
        <CardContent>
          {result.entries.length === 0 ? (
            <div className="flex flex-col items-center gap-1 py-12 text-center">
              <p className="text-sm font-medium">
                {filters.status
                  ? `No ${filters.status} actions`
                  : "Nothing here yet"}
              </p>
              <p className="max-w-sm text-sm text-muted-foreground">
                {filters.status
                  ? "Try a different status filter."
                  : "Once an automation matches new mail, every action it takes shows up here with an undo button."}
              </p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Automation</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="min-w-64">Reason</TableHead>
                  <TableHead className="text-right">
                    <span className="sr-only">Undo</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {result.entries.map((entry) => (
                  <TableRow key={entry.id}>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      <time
                        dateTime={entry.createdAt.toISOString()}
                        title={formatDateTime(entry.createdAt)}
                      >
                        {formatRelativeTime(entry.createdAt)}
                      </time>
                    </TableCell>
                    <TableCell className="max-w-40 truncate">
                      {entry.automationName ?? (
                        <span className="text-muted-foreground">
                          Deleted automation
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {describeStoredAction(entry.action, entry.params)}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={entry.status} />
                    </TableCell>
                    <TableCell className="min-w-64 whitespace-normal text-sm text-muted-foreground">
                      <p>{entry.reason}</p>
                      {entry.status === "failed" && entry.error ? (
                        <p className="mt-1 text-xs text-destructive">
                          {entry.error}
                        </p>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-right">
                      {entry.status === "done" ? (
                        <UndoButton actionLogId={entry.id} />
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {result.page > 0 || result.hasMore ? (
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">
            Page {result.page + 1}
          </span>
          <div className="flex gap-2">
            {result.page > 0 ? (
              <Link
                href={pageHref(filters.status, result.page - 1)}
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                Previous
              </Link>
            ) : null}
            {result.hasMore ? (
              <Link
                href={pageHref(filters.status, result.page + 1)}
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                Next
              </Link>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
