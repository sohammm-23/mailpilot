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
      <div className="flex h-28 items-end gap-[3px] border-b border-hairline pb-px">
        {daily.map((entry, index) => {
          const height =
            entry.total > 0
              ? Math.max(3, (entry.total / safeMax) * 100)
              : 1;
          return (
            <div
              key={entry.day}
              className="flex h-full min-w-[4px] flex-1 items-end"
              title={`${entry.day}: ${formatMoney(entry.total, currency)}`}
            >
              <div
                className={
                  entry.total > 0
                    ? "tick-grow w-full bg-signal/35"
                    : "w-full bg-route/60"
                }
                style={{
                  height: `${height}%`,
                  animationDelay: `${Math.min(index * 8, 240)}ms`,
                }}
              />
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex justify-between font-mono text-[10px] text-muted-foreground">
        <span>{daily[0]?.day ?? 1}</span>
        <span>{daily[Math.floor(daily.length / 2) - 1]?.day ?? ""}</span>
        <span>{daily[daily.length - 1]?.day ?? ""}</span>
      </div>
    </div>
  );
}
