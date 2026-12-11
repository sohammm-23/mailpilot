import { Badge } from "@/components/ui/badge";
import type { ActionStatus } from "@/lib/queries/activity";

const STATUS_STYLES: Record<
  ActionStatus,
  { label: string; className: string }
> = {
  done: {
    label: "Done",
    className: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  },
  suggested: {
    label: "Suggested",
    className: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
  },
  pending: {
    label: "Pending",
    className: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  },
  failed: {
    label: "Failed",
    className: "bg-destructive/10 text-destructive",
  },
  undone: {
    label: "Undone",
    className: "bg-muted text-muted-foreground",
  },
};

export function StatusBadge({ status }: { status: ActionStatus }) {
  const style = STATUS_STYLES[status];
  return (
    <Badge variant="outline" className={style.className}>
      {style.label}
    </Badge>
  );
}
