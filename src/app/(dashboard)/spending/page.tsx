import Link from "next/link";

import { CategoryBars } from "@/components/spending/category-bars";
import { DailyTrend } from "@/components/spending/daily-trend";
import { MonthPicker } from "@/components/spending/month-picker";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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

function StartCard() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Start tracking your spending</CardTitle>
        <CardDescription>
          mailpilot keeps an <span className="font-medium text-foreground">Expenses</span>{" "}
          spreadsheet with Date, Merchant, Category, Amount, Currency, Source and
          Note columns. It is created automatically the first time an automation
          logs an expense.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm text-muted-foreground">
          <li>Turn on the expense automation so bank messages become rows.</li>
          <li>Connect iPhone Shortcuts so bank SMS reach mailpilot.</li>
          <li>Come back here — this page reads the Expenses sheet by name.</li>
        </ol>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Link
            href={`/automations?prompt=${encodeURIComponent(START_PROMPT)}`}
            className="inline-flex min-h-10 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Create the expense automation
          </Link>
          <Link
            href="/settings/iphone"
            className="inline-flex min-h-10 items-center justify-center rounded-md border border-border px-4 text-sm font-medium transition-colors hover:bg-muted"
          >
            Set up iPhone Shortcuts
          </Link>
        </div>
        <p className="text-xs text-muted-foreground">
          Privacy: mailpilot uses Google&apos;s drive.file permission, so it can
          only see spreadsheets it created itself.
        </p>
      </CardContent>
    </Card>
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
      <div className="flex flex-col gap-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Spending</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Monthly totals, categories and top merchants from your Expenses
            sheet.
          </p>
        </div>
        <StartCard />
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
      <div className="flex flex-col gap-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Spending</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Monthly totals, categories and top merchants from your Expenses
            sheet.
          </p>
        </div>
        <Card>
          <CardHeader>
            <CardTitle>Connect Google to see spending</CardTitle>
            <CardDescription>
              Your Expenses sheet exists, but this session has no Google
              connection. Sign in with Google again from the home page.
            </CardDescription>
          </CardHeader>
        </Card>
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
      ? "text-destructive"
      : change.direction === "down"
        ? "text-emerald-600"
        : "text-muted-foreground";

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Spending</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            From your &ldquo;{EXPENSE_SHEET}&rdquo; sheet. Amounts are parsed
            from the Amount column.
          </p>
        </div>
        <Link
          href={link.url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-9 items-center justify-center rounded-md border border-border px-3 text-sm font-medium transition-colors hover:bg-muted"
        >
          Open in Google Sheets ↗
        </Link>
      </div>

      <MonthPicker
        month={month}
        label={summary.label}
        previousMonth={shiftMonth(month, -1)}
        nextMonth={shiftMonth(month, 1)}
        maxMonth={currentMonth}
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <Card size="sm">
          <CardHeader>
            <CardDescription>Total spent</CardDescription>
            <CardTitle className="text-2xl tabular-nums">
              {formatMoney(summary.total, summary.currency)}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card size="sm">
          <CardHeader>
            <CardDescription>Transactions</CardDescription>
            <CardTitle className="text-2xl tabular-nums">
              {summary.count}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card size="sm">
          <CardHeader>
            <CardDescription>Month over month</CardDescription>
            <CardTitle className={`text-base tabular-nums ${changeClass}`}>
              {changeText}
            </CardTitle>
          </CardHeader>
        </Card>
      </div>

      {summary.count === 0 ? (
        <Card size="sm">
          <CardHeader>
            <CardTitle>No expenses logged for {summary.label}</CardTitle>
            <CardDescription>
              New rows appear as your automations run. Use the month selector to
              look at another month.
            </CardDescription>
          </CardHeader>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>By category</CardTitle>
          <CardDescription>
            {formatMoney(summary.total, summary.currency)} across{" "}
            {summary.byCategory.length}{" "}
            {summary.byCategory.length === 1 ? "category" : "categories"}.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <CategoryBars items={summary.byCategory} currency={summary.currency} />
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Top merchants</CardTitle>
            <CardDescription>Where the money went this month.</CardDescription>
          </CardHeader>
          <CardContent>
            {summary.topMerchants.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No merchants this month yet.
              </p>
            ) : (
              <ol className="flex flex-col gap-2">
                {summary.topMerchants.map((merchant, index) => (
                  <li
                    key={merchant.name}
                    className="flex items-baseline justify-between gap-3 text-sm"
                  >
                    <span className="flex min-w-0 items-baseline gap-2">
                      <span className="w-4 text-muted-foreground tabular-nums">
                        {index + 1}.
                      </span>
                      <span className="truncate font-medium">
                        {merchant.name}
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {merchant.count}×
                      </span>
                    </span>
                    <span className="shrink-0 tabular-nums text-muted-foreground">
                      {formatMoney(merchant.total, summary.currency)}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Daily trend</CardTitle>
            <CardDescription>
              Spending per day in {summary.label}.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <DailyTrend
              daily={summary.daily}
              maxDaily={summary.maxDaily}
              currency={summary.currency}
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
