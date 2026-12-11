import type { DailyTotal } from "@/lib/spending/aggregate";
import { formatMoney } from "@/lib/spending/aggregate";

export function DailyTrend({
  daily,
  maxDaily,
  currency,
}: {
  daily: DailyTotal[];
  maxDaily: number;
  currency: string;
}) {
  const safeMax = maxDaily > 0 ? maxDaily : 1;

  return (
    <div>
      <div className="flex h-32 items-end gap-[2px] overflow-x-auto pb-1">
        {daily.map((entry) => {
          const height =
            entry.total > 0
              ? Math.max(4, (entry.total / safeMax) * 100)
              : 2;
          return (
            <div
              key={entry.day}
              className="flex h-full min-w-[6px] flex-1 items-end"
              title={`${entry.day}: ${formatMoney(entry.total, currency)}`}
            >
              <div
                className={
                  entry.total > 0
                    ? "w-full rounded-t-sm bg-primary"
                    : "w-full rounded-t-sm bg-muted"
                }
                style={{ height: `${height}%` }}
              />
            </div>
          );
        })}
      </div>
      <div className="mt-1 flex justify-between text-[0.65rem] text-muted-foreground">
        <span>{daily[0]?.day ?? 1}</span>
        <span>{daily[Math.floor(daily.length / 2) - 1]?.day ?? ""}</span>
        <span>{daily[daily.length - 1]?.day ?? ""}</span>
      </div>
    </div>
  );
}
