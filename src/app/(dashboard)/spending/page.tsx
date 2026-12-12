import Link from "next/link";

import { CategoryBars } from "@/components/spending/category-bars";
import { DailyTrend } from "@/components/spending/daily-trend";
import { MonthPicker } from "@/components/spending/month-picker";
import { buttonVariants } from "@/components/ui/button";
import { GoogleNotConnectedError } from "@/lib/google/oauth";
import { createGoogleServices } from "@/lib/integrations/google-services";
import { readSheetLink } from "@/lib/integrations/sheets/store";
import {
  aggregateMonth,
  compareMonthTotals,
  currentMonthKey,
  formatMoney,
  isMonthKey,
  monthLabel,
  shiftMonth,
  type ExpenseRecord,
} from "@/lib/spending/aggregate";
import { EXPENSE_SHEET, readExpenseRows } from "@/lib/spending/sheet";
import { requireUser } from "@/lib/session";

// Session and Sheets reads are per-request; opt this route out of prerendering.
export const instant = false;

type SpendingPageProps = {
  searchParams: Promise<{ month?: string | string[] | undefined }>;
};

const TIME_ZONE = "Asia/Kolkata";
const START_PROMPT =
  "When I get a bank SMS saying debited, log it to my Expenses sheet and notify me";

function firstParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

function StartSection() {
  return (
    <section className="flex max-w-2xl flex-col gap-4">
      <h2 className="font-display text-2xl tracking-tight">
        Start tracking your spending
      </h2>
      <p className="text-sm leading-relaxed text-muted-foreground">
        mailpilot keeps an{" "}
        <span className="font-medium text-foreground">Expenses</span> spreadsheet
        with Date, Merchant, Category, Amount, Currency, Source and Note columns.
        It is created the first time an automation logs an expense.
      </p>
      <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm text-muted-foreground">
        <li>Turn on the expense automation so bank messages become rows.</li>
        <li>Connect iPhone Shortcuts so bank SMS reach mailpilot.</li>
        <li>Come back here. This page reads the Expenses sheet by name.</li>
      </ol>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Link
          href={`/automations?prompt=${encodeURIComponent(START_PROMPT)}`}
          className={buttonVariants({ className: "h-11 px-4" })}
        >
          Create the expense automation
        </Link>
        <Link
          href="/settings/iphone"
          className={buttonVariants({
            variant: "outline",
            className: "h-11 px-4",
          })}
        >
          Set up iPhone Shortcuts
        </Link>
      </div>
      <p className="border-l border-hairline pl-3 text-xs leading-relaxed text-muted-foreground">
        Privacy: mailpilot uses Google&apos;s drive.file permission, so it can
        only see spreadsheets it created itself.
      </p>
    </section>
  );
}

export default async function SpendingPage({ searchParams }: SpendingPageProps) {
  const user = await requireUser();
  const params = await searchParams;

  const now = new Date();
  const currentMonth = currentMonthKey(now, TIME_ZONE);
  const requested = firstParam(params.month);
  const month = isMonthKey(requested) ? requested : currentMonth;

  const link = await readSheetLink(user.id, EXPENSE_SHEET);
  if (!link) {
    return (
      <div className="flex flex-col gap-10">
        <header>
          <h1 className="font-display text-4xl tracking-tight sm:text-5xl">
            Spending
          </h1>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
            Monthly totals, categories and top merchants from your Expenses
            sheet.
          </p>
        </header>
        <StartSection />
      </div>
    );
  }

  let rows: ExpenseRecord[] = [];
  try {
    const services = await createGoogleServices(user.id);
    rows = await readExpenseRows(services.sheets, link);
  } catch (error) {
    if (!(error instanceof GoogleNotConnectedError)) throw error;
    return (
      <div className="flex flex-col gap-10">
        <header>
          <h1 className="font-display text-4xl tracking-tight sm:text-5xl">
            Spending
          </h1>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
            Monthly totals, categories and top merchants from your Expenses
            sheet.
          </p>
        </header>
        <p className="max-w-xl text-sm text-muted-foreground">
          Your Expenses sheet exists, but this session has no Google connection.
          Sign in with Google again from the home page.
        </p>
      </div>
    );
  }

  const summary = aggregateMonth(rows, month);
  const previous = aggregateMonth(rows, shiftMonth(month, -1));
  const change = compareMonthTotals(summary.total, previous.total);
  const previousLabel = monthLabel(previous.month);

  const changeText =
    change.percent === null
      ? change.absolute === 0
        ? "No change"
        : "No spending last month"
      : `${change.percent > 0 ? "+" : ""}${change.percent.toFixed(1)}% vs ${previousLabel}`;

  const changeClass =
    change.direction === "up"
      ? "text-failed"
      : change.direction === "down"
        ? "text-done"
        : "text-muted-foreground";

  return (
    <div className="flex flex-col gap-10">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-4xl tracking-tight sm:text-5xl">
            Spending
          </h1>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
            From your &ldquo;{EXPENSE_SHEET}&rdquo; sheet. Amounts are parsed
            from the Amount column.
          </p>
        </div>
        <Link
          href={link.url}
          target="_blank"
          rel="noreferrer"
          className="link-underline w-fit font-mono text-[11px] uppercase tracking-[0.1em] text-muted-foreground hover:text-foreground"
        >
          Open in Google Sheets ↗
        </Link>
      </header>

      <MonthPicker
        month={month}
        label={summary.label}
        previousMonth={shiftMonth(month, -1)}
        nextMonth={shiftMonth(month, 1)}
        maxMonth={currentMonth}
      />

      <section
        aria-label="Totals"
        className="grid gap-6 border-y border-hairline py-7 sm:grid-cols-[1fr_auto] sm:items-end"
      >
        <div className="flex flex-col gap-1">
          <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
            Total spent
          </span>
          <p className="font-display text-6xl leading-none tracking-[-0.02em] text-signal tabular sm:text-7xl">
            {formatMoney(summary.total, summary.currency)}
          </p>
        </div>
        <dl className="grid grid-cols-2 gap-8 sm:text-right">
          <div className="flex flex-col gap-1">
            <dt className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
              Transactions
            </dt>
            <dd className="font-display text-3xl leading-none tabular">
              {summary.count}
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
              Month over month
            </dt>
            <dd className={`font-mono text-sm tabular ${changeClass}`}>
              {changeText}
            </dd>
          </div>
        </dl>
      </section>

      {summary.count === 0 ? (
        <p className="max-w-xl text-sm text-muted-foreground">
          No expenses logged for {summary.label}. New rows appear as your
          automations run. Use the month selector to look at another month.
        </p>
      ) : null}

      <section className="flex flex-col gap-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-display text-2xl tracking-tight">By category</h2>
          <p className="font-mono text-[11px] text-muted-foreground">
            {formatMoney(summary.total, summary.currency)} across{" "}
            {summary.byCategory.length}{" "}
            {summary.byCategory.length === 1 ? "category" : "categories"}
          </p>
        </div>
        <CategoryBars items={summary.byCategory} currency={summary.currency} />
      </section>

      <div className="grid gap-10 lg:grid-cols-2">
        <section className="flex flex-col gap-4">
          <h2 className="font-display text-2xl tracking-tight">Top merchants</h2>
          {summary.topMerchants.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No merchants this month yet.
            </p>
          ) : (
            <ol className="flex flex-col">
              {summary.topMerchants.map((merchant, index) => (
                <li
                  key={merchant.name}
                  className="flex items-baseline justify-between gap-3 border-b border-hairline py-2.5 text-sm last:border-b-0"
                >
                  <span className="flex min-w-0 items-baseline gap-2">
                    <span className="w-5 font-mono text-[10px] text-muted-foreground tabular">
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <span className="truncate font-medium">
                      {merchant.name}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                      {merchant.count}×
                    </span>
                  </span>
                  <span className="shrink-0 font-mono text-xs tabular text-muted-foreground">
                    {formatMoney(merchant.total, summary.currency)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section className="flex flex-col gap-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-display text-2xl tracking-tight">Daily trend</h2>
            <p className="font-mono text-[10px] text-muted-foreground">
              {summary.label}
            </p>
          </div>
          <DailyTrend
            daily={summary.daily}
            maxDaily={summary.maxDaily}
            currency={summary.currency}
          />
        </section>
      </div>
    </div>
  );
}
