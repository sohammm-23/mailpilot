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
    <div className="flex flex-wrap items-center gap-3">
      <Link
        href={monthHref(previousMonth)}
        aria-label={`Show ${previousMonth}`}
        className="grid size-11 place-items-center font-mono text-sm text-muted-foreground transition-colors hover:text-foreground"
      >
        ←
      </Link>

      <form method="get" action="/spending" className="flex items-center gap-3">
        <label htmlFor="spending-month" className="sr-only">
          Month
        </label>
        <input
          id="spending-month"
          type="month"
          name="month"
          defaultValue={month}
          max={maxMonth}
          className="h-11 border-0 border-b border-hairline bg-transparent px-0 font-mono text-base sm:text-sm outline-none focus-visible:border-signal"
        />
        <button
          type="submit"
          className="link-underline h-11 font-mono text-[11px] uppercase tracking-[0.1em] text-muted-foreground hover:text-foreground"
        >
          View
        </button>
      </form>

      {canGoNext ? (
        <Link
          href={monthHref(nextMonth)}
          aria-label={`Show ${nextMonth}`}
          className="grid size-11 place-items-center font-mono text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          →
        </Link>
      ) : (
        <span
          aria-hidden="true"
          className="grid size-11 place-items-center font-mono text-sm text-muted-foreground/30"
        >
          →
        </span>
      )}

      <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-muted-foreground">
        {label}
      </span>
    </div>
  );
}
