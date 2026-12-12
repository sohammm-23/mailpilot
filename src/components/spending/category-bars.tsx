import type { CategoryTotal } from "@/lib/spending/aggregate";
import { formatMoney } from "@/lib/spending/aggregate";

export function CategoryBars({
  items,
  currency,
}: {
  items: CategoryTotal[];
  currency: string;
}) {
  if (items.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No categorised spending this month yet.
      </p>
    );
  }

  const max = items.reduce((largest, item) => Math.max(largest, item.total), 0);
  const safeMax = max > 0 ? max : 1;

  return (
    <ul className="flex flex-col gap-3.5">
      {items.map((item, index) => {
        const width = Math.max(1.5, (Math.max(item.total, 0) / safeMax) * 100);
        return (
          <li key={item.key} className="flex flex-col gap-1.5">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="font-medium">{item.key}</span>
              <span className="tabular text-muted-foreground">
                {formatMoney(item.total, currency)}
              </span>
            </div>
            <div
              className="h-px w-full bg-hairline"
              role="presentation"
            >
              <div
                className="bar-grow h-px bg-signal"
                style={{
                  width: `${width}%`,
                  animationDelay: `${index * 40}ms`,
                }}
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
