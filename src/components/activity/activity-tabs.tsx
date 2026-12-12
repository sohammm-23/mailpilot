"use client";

import { useRouter } from "next/navigation";
import { useOptimistic, useTransition } from "react";

import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

export type ActivityTab = "actions" | "runs";

/**
 * Actions / Runs switch. The URL stays the source of truth so pagination and
 * filters keep working; the tab list just drives navigation.
 */
export function ActivityTabs({
  value,
  children,
}: {
  value: ActivityTab;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [current, setCurrent] = useOptimistic(value);
  const [isPending, startTransition] = useTransition();

  return (
    <Tabs
      value={current}
      onValueChange={(next) => {
        if (next === current) return;
        startTransition(() => {
          setCurrent(next as ActivityTab);
          router.push(next === "runs" ? "/activity?tab=runs" : "/activity");
        });
      }}
      className="gap-5"
    >
      <TabsList
        variant="line"
        className="h-auto w-fit gap-6 border-b border-hairline p-0"
      >
        <TabsTrigger
          value="actions"
          className="h-10 flex-none px-0 pb-2 text-sm after:bottom-0 after:bg-signal"
        >
          Actions
        </TabsTrigger>
        <TabsTrigger
          value="runs"
          className="h-10 flex-none px-0 pb-2 text-sm after:bottom-0 after:bg-signal"
        >
          Runs
        </TabsTrigger>
      </TabsList>
      <div aria-busy={isPending}>{children}</div>
    </Tabs>
  );
}
