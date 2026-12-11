/**
 * The canonical expense sheet convention shared by the compiler prompt, the
 * Sheets integration and the Spending page.
 *
 * New spreadsheets created by `sheets.append_row` are expected to use these
 * columns so the Spending page can read them without configuration.
 */
import type { sheets_v4 } from "googleapis";

import { readSheetValues } from "@/lib/integrations/sheets/api";
import type { SheetLink } from "@/lib/integrations/sheets/store";

import type { ExpenseRecord } from "./aggregate";

export const EXPENSE_SHEET = "Expenses";

export const EXPENSE_HEADERS = [
  "Date",
  "Merchant",
  "Category",
  "Amount",
  "Currency",
  "Source",
  "Note",
] as const;

export const EXPENSE_CATEGORIES = [
  "Food",
  "Groceries",
  "Shopping",
  "Travel",
  "Transport",
  "Bills",
  "Subscriptions",
  "Entertainment",
  "Health",
  "Education",
  "Transfers",
  "Other",
] as const;

export const MAX_EXPENSE_ROWS = 5000;

function findColumn(headers: string[], name: string): number {
  const wanted = name.toLowerCase();
  return headers.findIndex((header) => header.trim().toLowerCase() === wanted);
}

/**
 * Turn raw sheet values (header row + data) into expense records. Unknown
 * column positions are tolerated because users may reorder the canonical
 * columns; missing columns read as empty strings.
 */
export function expenseRowsFromValues(values: string[][]): ExpenseRecord[] {
  if (values.length < 2) return [];
  const headers = (values[0] ?? []).map((header) => header.trim());

  const index = {
    date: findColumn(headers, "Date"),
    merchant: findColumn(headers, "Merchant"),
    category: findColumn(headers, "Category"),
    amount: findColumn(headers, "Amount"),
    currency: findColumn(headers, "Currency"),
    source: findColumn(headers, "Source"),
    note: findColumn(headers, "Note"),
  };

  const cell = (row: string[], column: number): string =>
    column >= 0 ? (row[column] ?? "") : "";

  return values
    .slice(1)
    .filter((row) => row.some((value) => value.trim().length > 0))
    .slice(0, MAX_EXPENSE_ROWS)
    .map((row) => ({
      date: cell(row, index.date),
      merchant: cell(row, index.merchant),
      category: cell(row, index.category),
      amount: cell(row, index.amount),
      currency: cell(row, index.currency),
      source: cell(row, index.source),
      note: cell(row, index.note),
    }));
}

/** Read the canonical expense sheet (capped at 5000 data rows). */
export async function readExpenseRows(
  sheets: sheets_v4.Sheets,
  link: SheetLink,
): Promise<ExpenseRecord[]> {
  const values = await readSheetValues(sheets, link, {
    maxRows: MAX_EXPENSE_ROWS + 1,
  });
  return expenseRowsFromValues(values);
}
