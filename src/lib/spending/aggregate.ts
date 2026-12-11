/**
 * Pure spending aggregation.
 *
 * The Spending page and the `sheets.read_summary` action both consume these
 * helpers; keeping them pure makes currency/date parsing thoroughly testable
 * without Google or Postgres.
 */
import { EXPENSE_CATEGORIES } from "./sheet";

export type ExpenseRecord = {
  /** Sheet `Date` cell, usually ISO but may be a Sheets date serial. */
  date: string;
  merchant: string;
  category: string;
  /** Sheet `Amount` cell; currency prefixes/symbols are parsed. */
  amount: string;
  currency: string;
  source?: string;
  note?: string;
};

export type DateParts = {
  year: number;
  /** 1-12. */
  month: number;
  /** 1-31. */
  day: number;
};

const SHEETS_EPOCH_MS = Date.UTC(1899, 11, 30);
const DAY_MS = 24 * 60 * 60 * 1000;
const MONTH_KEY = /^(\d{4})-(\d{2})$/;
const ISO_DATE = /^(\d{4})-(\d{1,2})-(\d{1,2})/;
const YMD_SLASH = /^(\d{4})\/(\d{1,2})\/(\d{1,2})/;
const DMY = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/;

function validParts(
  year: number,
  month: number,
  day: number,
): DateParts | null {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    year < 1900 ||
    year > 2200 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return null;
  }
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

/**
 * Parse "₹1,299.50", "1299.5", "INR 499", "1.299,50" or a number.
 * Returns `null` when there is no finite amount.
 */
export function parseAmount(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value !== "string") return null;

  let text = value.trim();
  if (!text) return null;

  let parenthesised = false;
  if (/^\(.*\)$/.test(text)) {
    parenthesised = true;
    text = text.slice(1, -1);
  }

  // Keep digits, separators and signs; drop currency symbols/codes/spaces.
  text = text.replace(/[^\d.,+-]/g, "");
  if (!/\d/.test(text)) return null;

  const lastComma = text.lastIndexOf(",");
  const lastDot = text.lastIndexOf(".");

  if (lastComma !== -1 && lastDot !== -1) {
    // The last separator is the decimal separator; the other is thousands.
    if (lastComma > lastDot) {
      text = text.replace(/\./g, "").replace(/,/g, ".");
    } else {
      text = text.replace(/,/g, "");
    }
  } else if (lastComma !== -1) {
    const commaCount = (text.match(/,/g) ?? []).length;
    if (commaCount > 1 || /^\d{1,3}(,\d{3})+$/.test(text)) {
      text = text.replace(/,/g, "");
    } else {
      text = text.replace(",", ".");
    }
  } else if (lastDot !== -1) {
    const dotCount = (text.match(/\./g) ?? []).length;
    if (dotCount > 1) {
      const head = text.slice(0, lastDot).replace(/\./g, "");
      text = `${head}.${text.slice(lastDot + 1)}`;
    }
  }

  const parsed = Number.parseFloat(text);
  if (!Number.isFinite(parsed)) return null;
  return parenthesised ? -Math.abs(parsed) : parsed;
}

/**
 * Parse a date cell into calendar parts. Supports ISO strings, `YYYY/MM/DD`,
 * `DD/MM/YYYY` (Indian convention when ambiguous) and Sheets date serials.
 */
export function parseSheetDate(value: unknown): DateParts | null {
  if (typeof value === "number") {
    return parseSerialDate(value);
  }
  if (typeof value !== "string") return null;

  const text = value.trim();
  if (!text) return null;

  const iso = ISO_DATE.exec(text);
  if (iso) {
    return validParts(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  }

  const ymd = YMD_SLASH.exec(text);
  if (ymd) {
    return validParts(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]));
  }

  const dmy = DMY.exec(text);
  if (dmy) {
    const first = Number(dmy[1]);
    const second = Number(dmy[2]);
    const year = Number(dmy[3]);
    if (first > 12) return validParts(year, second, first);
    if (second > 12) return validParts(year, first, second);
    // Ambiguous: the app targets Indian users, so prefer day-first.
    return validParts(year, second, first);
  }

  if (/^\d+(\.\d+)?$/.test(text)) {
    return parseSerialDate(Number(text));
  }

  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;
  return validParts(
    parsed.getUTCFullYear(),
    parsed.getUTCMonth() + 1,
    parsed.getUTCDate(),
  );
}

function parseSerialDate(serial: number): DateParts | null {
  if (!Number.isFinite(serial) || serial < 20000 || serial > 80000) {
    return null;
  }
  const date = new Date(SHEETS_EPOCH_MS + Math.floor(serial) * DAY_MS);
  return validParts(
    date.getUTCFullYear(),
    date.getUTCMonth() + 1,
    date.getUTCDate(),
  );
}

/** `2026-12-01T...` / date serial -> `2026-12`. */
export function monthKeyOf(value: unknown): string | null {
  const parts = parseSheetDate(value);
  if (!parts) return null;
  return `${parts.year}-${String(parts.month).padStart(2, "0")}`;
}

export function isMonthKey(value: string): boolean {
  const match = MONTH_KEY.exec(value);
  if (!match) return false;
  const month = Number(match[2]);
  return month >= 1 && month <= 12;
}

/** The calendar month of an instant in an IANA zone, e.g. `2026-12`. */
export function monthKeyInTimeZone(
  instant: Date,
  timeZone: string,
): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
  }).formatToParts(instant);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  if (!year || !month) {
    throw new RangeError(`Could not resolve the month in "${timeZone}"`);
  }
  return `${year}-${month}`;
}

export function currentMonthKey(
  now: Date,
  timeZone = "Asia/Kolkata",
): string {
  try {
    return monthKeyInTimeZone(now, timeZone);
  } catch {
    return monthKeyInTimeZone(now, "Asia/Kolkata");
  }
}

/** Shift `YYYY-MM` by whole months (handles year boundaries). */
export function shiftMonth(month: string, delta: number): string {
  const match = MONTH_KEY.exec(month);
  if (!match) throw new RangeError(`Invalid month "${month}"`);
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function daysInMonth(month: string): number {
  const match = MONTH_KEY.exec(month);
  if (!match) throw new RangeError(`Invalid month "${month}"`);
  return new Date(Date.UTC(Number(match[1]), Number(match[2]), 0)).getUTCDate();
}

export function monthLabel(month: string): string {
  const match = MONTH_KEY.exec(month);
  if (!match) throw new RangeError(`Invalid month "${month}"`);
  return new Intl.DateTimeFormat("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1)));
}

export function normaliseCategory(category: string): string {
  const trimmed = category.trim();
  if (!trimmed) return "Other";
  const known = EXPENSE_CATEGORIES.find(
    (candidate) => candidate.toLowerCase() === trimmed.toLowerCase(),
  );
  return known ?? trimmed;
}

export function normaliseMerchant(merchant: string): string {
  return merchant.trim() || "Unknown";
}

/** Pick the most common currency in a set of rows; INR when none is set. */
export function dominantCurrency(rows: ExpenseRecord[]): string {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const currency = row.currency.trim().toUpperCase();
    if (!currency) continue;
    counts.set(currency, (counts.get(currency) ?? 0) + 1);
  }
  let best = "INR";
  let bestCount = 0;
  for (const [currency, count] of counts) {
    if (count > bestCount) {
      best = currency;
      bestCount = count;
    }
  }
  return best;
}

export type CategoryTotal = { key: string; total: number };
export type MerchantTotal = { name: string; total: number; count: number };
export type DailyTotal = { day: number; total: number };

export type SpendingSummary = {
  month: string;
  label: string;
  total: number;
  count: number;
  currency: string;
  byCategory: CategoryTotal[];
  topMerchants: MerchantTotal[];
  daily: DailyTotal[];
  maxDaily: number;
};

/** One month of expenses, ready for the page. Rows outside `month` are ignored. */
export function aggregateMonth(
  rows: ExpenseRecord[],
  month: string,
): SpendingSummary {
  const matched = rows.filter((row) => monthKeyOf(row.date) === month);
  const categoryTotals = new Map<string, number>();
  const merchantTotals = new Map<string, { total: number; count: number }>();
  const daily: DailyTotal[] = Array.from(
    { length: daysInMonth(month) },
    (_, index) => ({ day: index + 1, total: 0 }),
  );

  let total = 0;
  for (const row of matched) {
    const amount = parseAmount(row.amount);
    const category = normaliseCategory(row.category);
    const merchant = normaliseMerchant(row.merchant);

    categoryTotals.set(category, (categoryTotals.get(category) ?? 0) + (amount ?? 0));

    const merchantEntry = merchantTotals.get(merchant) ?? { total: 0, count: 0 };
    merchantEntry.total += amount ?? 0;
    merchantEntry.count += 1;
    merchantTotals.set(merchant, merchantEntry);

    if (amount !== null) {
      total += amount;
      const parts = parseSheetDate(row.date);
      if (parts && parts.day >= 1 && parts.day <= daily.length) {
        daily[parts.day - 1].total += amount;
      }
    }
  }

  const byCategory = [...categoryTotals.entries()]
    .map(([key, categoryTotal]) => ({ key, total: categoryTotal }))
    .sort((a, b) => b.total - a.total || a.key.localeCompare(b.key));

  const topMerchants = [...merchantTotals.entries()]
    .map(([name, entry]) => ({ name, total: entry.total, count: entry.count }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
    .slice(0, 5);

  return {
    month,
    label: monthLabel(month),
    total,
    count: matched.length,
    currency: dominantCurrency(matched),
    byCategory,
    topMerchants,
    daily,
    maxDaily: daily.reduce((maximum, entry) => Math.max(maximum, entry.total), 0),
  };
}

export type MonthChange = {
  previousTotal: number;
  absolute: number;
  /** Null when the previous month was zero (no meaningful percentage). */
  percent: number | null;
  direction: "up" | "down" | "flat";
};

export function compareMonthTotals(
  currentTotal: number,
  previousTotal: number,
): MonthChange {
  const absolute = currentTotal - previousTotal;
  const percent =
    previousTotal === 0 ? null : (absolute / Math.abs(previousTotal)) * 100;
  const direction = absolute > 0 ? "up" : absolute < 0 ? "down" : "flat";
  return { previousTotal, absolute, percent, direction };
}

export function formatMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: currency || "INR",
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${currency || "INR"} ${amount.toFixed(2)}`;
  }
}
