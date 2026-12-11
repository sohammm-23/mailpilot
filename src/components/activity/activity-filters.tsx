"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { ActionStatus } from "@/lib/queries/activity";

const STATUS_ITEMS = {
  all: "All statuses",
  done: "Done",
  suggested: "Suggested",
  pending: "Pending",
  failed: "Failed",
  undone: "Undone",
} as const;

type FilterValue = keyof typeof STATUS_ITEMS;

export function ActivityFilters({
  status,
}: {
  status: ActionStatus | undefined;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const value: FilterValue = status ?? "all";

  function handleChange(next: FilterValue) {
    const params = new URLSearchParams();
    if (next !== "all") params.set("status", next);
    const query = params.toString();

    startTransition(() => {
      router.push(query ? `/activity?${query}` : "/activity");
    });
  }

  return (
    <div className="flex items-center gap-2">
      <label
        htmlFor="activity-status"
        className="text-sm text-muted-foreground"
      >
        Status
      </label>
      <Select
        items={STATUS_ITEMS}
        value={value}
        onValueChange={(next) => {
          if (next) handleChange(next);
        }}
        disabled={isPending}
      >
        <SelectTrigger id="activity-status" size="sm" className="w-40">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All statuses</SelectItem>
          <SelectItem value="done">Done</SelectItem>
          <SelectItem value="suggested">Suggested</SelectItem>
          <SelectItem value="pending">Pending</SelectItem>
          <SelectItem value="failed">Failed</SelectItem>
          <SelectItem value="undone">Undone</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}
