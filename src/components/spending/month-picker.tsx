import Link from "next/link";

function monthHref(month: string): string {
  return `/spending?month=${month}`;
}

export function MonthPicker({
  month,
  label,
  previousMonth,
  nextMonth,
  maxMonth,
}: {
  month: string;
  label: string;
  previousMonth: string;
  nextMonth: string;
  maxMonth: string;
}) {
  const canGoNext = nextMonth <= maxMonth;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Link
        href={monthHref(previousMonth)}
        aria-label={`Show ${previousMonth}`}
        className="grid size-9 place-items-center rounded-md border border-border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      >
        ←
      </Link>

      <form method="get" action="/spending" className="flex items-center gap-2">
        <label htmlFor="spending-month" className="sr-only">
          Month
        </label>
        <input
          id="spending-month"
          type="month"
          name="month"
          defaultValue={month}
          max={maxMonth}
          className="h-9 rounded-md border border-input bg-background px-2 text-sm shadow-xs outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        />
        <button
          type="submit"
          className="h-9 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
        >
          View
        </button>
      </form>

      {canGoNext ? (
        <Link
          href={monthHref(nextMonth)}
          aria-label={`Show ${nextMonth}`}
          className="grid size-9 place-items-center rounded-md border border-border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          →
        </Link>
      ) : (
        <span
          aria-hidden="true"
          className="grid size-9 place-items-center rounded-md border border-border/40 text-muted-foreground/40"
        >
          →
        </span>
      )}

      <span className="text-sm font-medium">{label}</span>
    </div>
  );
}
