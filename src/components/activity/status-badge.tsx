import { cn } from "cn";

import type { ActionStatus } from "@/lib/queries/activity";

const STATUS: Record<
  ActionStatus,
  { label: string; dot: string; text: string }
> = {
  done: { label: "Done", dot: "bg-done", text: "text-done" },
  suggested: {
    label: "Suggested",
    dot: "bg-suggested",
    text: "text-suggested",
  },
  pending: { label: "Pending", dot: "bg-pending", text: "text-pending" },
  failed: { label: "Failed", dot: "bg-failed", text: "text-failed" },
  undone: {
    label: "Undone",
    dot: "bg-muted-foreground/50",
    text: "text-muted-foreground",
  },
};

/** Status as a dot and a word, not a pill. */
export function StatusBadge({ status }: { status: ActionStatus }) {
  const style = STATUS[status];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.1em]",
        style.text,
      )}
    >
      <span aria-hidden className={cn("size-1.5 rounded-full", style.dot)} />
      {style.label}
    </span>
  );
}
