import { cn } from "cn";

import type { WorkflowRunStatus } from "@/lib/queries/runs";
import type { StepRunStatus } from "@/lib/workflow/types";

const RUN_STYLES: Record<
  WorkflowRunStatus,
  { label: string; dot: string; text: string }
> = {
  running: { label: "Running", dot: "bg-suggested", text: "text-suggested" },
  completed: { label: "Completed", dot: "bg-done", text: "text-done" },
  stopped: {
    label: "Stopped by filter",
    dot: "bg-muted-foreground/50",
    text: "text-muted-foreground",
  },
  waiting_approval: {
    label: "Waiting for approval",
    dot: "bg-pending",
    text: "text-pending",
  },
  failed: { label: "Failed", dot: "bg-failed", text: "text-failed" },
};

const STEP_STYLES: Record<StepRunStatus, { label: string; dot: string; text: string }> = {
  done: { label: "Done", dot: "bg-done", text: "text-done" },
  suggested: { label: "Suggested", dot: "bg-suggested", text: "text-suggested" },
  waiting_approval: {
    label: "Waiting",
    dot: "bg-pending",
    text: "text-pending",
  },
  skipped: {
    label: "Skipped",
    dot: "bg-muted-foreground/40",
    text: "text-muted-foreground",
  },
  stopped: {
    label: "No match",
    dot: "bg-muted-foreground/40",
    text: "text-muted-foreground",
  },
  failed: { label: "Failed", dot: "bg-failed", text: "text-failed" },
};

function Mark({
  dot,
  text,
  label,
}: {
  dot: string;
  text: string;
  label: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.1em]",
        text,
      )}
    >
      <span aria-hidden className={cn("size-1.5 rounded-full", dot)} />
      {label}
    </span>
  );
}

export function RunStatusBadge({ status }: { status: WorkflowRunStatus }) {
  const style = RUN_STYLES[status];
  return <Mark dot={style.dot} text={style.text} label={style.label} />;
}

export function StepStatusBadge({ status }: { status: StepRunStatus }) {
  const style = STEP_STYLES[status];
  return <Mark dot={style.dot} text={style.text} label={style.label} />;
}
