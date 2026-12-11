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
    <ul className="flex flex-col gap-3">
      {items.map((item) => {
        const width = Math.max(2, (Math.max(item.total, 0) / safeMax) * 100);
        return (
          <li key={item.key} className="flex flex-col gap-1">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="font-medium">{item.key}</span>
              <span className="tabular-nums text-muted-foreground">
                {formatMoney(item.total, currency)}
              </span>
            </div>
            <div
              className="h-2.5 overflow-hidden rounded-full bg-muted"
              role="presentation"
            >
              <div
                className="h-full rounded-full bg-primary"
                style={{ width: `${width}%` }}
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
