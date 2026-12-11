import { Badge } from "@/components/ui/badge";
import type { WorkflowRunStatus } from "@/lib/queries/runs";
import type { StepRunStatus } from "@/lib/workflow/types";

const RUN_STYLES: Record<
  WorkflowRunStatus,
  { label: string; className: string }
> = {
  running: {
    label: "Running",
    className: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
  },
  completed: {
    label: "Completed",
    className: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  },
  stopped: {
    label: "Stopped by filter",
    className: "bg-muted text-muted-foreground",
  },
  waiting_approval: {
    label: "Waiting for approval",
    className: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  },
  failed: {
    label: "Failed",
    className: "bg-destructive/10 text-destructive",
  },
};

const STEP_STYLES: Record<StepRunStatus, string> = {
  done: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  suggested: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
  waiting_approval: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  skipped: "bg-muted text-muted-foreground",
  stopped: "bg-muted text-muted-foreground",
  failed: "bg-destructive/10 text-destructive",
};

export function RunStatusBadge({ status }: { status: WorkflowRunStatus }) {
  const style = RUN_STYLES[status];
  return (
    <Badge variant="outline" className={style.className}>
      {style.label}
    </Badge>
  );
}

export function StepStatusBadge({ status }: { status: StepRunStatus }) {
  return (
    <Badge
      variant="outline"
      className={`${STEP_STYLES[status]} capitalize`}
    >
      {status.replace(/_/g, " ")}
    </Badge>
  );
}
