import type { sheets_v4 } from "googleapis";
import { z } from "zod";

import { parseAmount, monthKeyOf, parseSheetDate } from "@/lib/spending/aggregate";
import {
  EXPENSE_CATEGORIES,
  EXPENSE_HEADERS,
  EXPENSE_SHEET,
} from "@/lib/spending/sheet";
import type {
  ActionDef,
  FieldSpec,
  JsonObject,
  StepContext,
  StepResult,
} from "@/lib/workflow/types";

import {
  appendSheetRow,
  clearSheetRange,
  columnIndex,
  columnLetter,
  ensureSpreadsheet,
  quoteSheetTitle,
  readSheetTable,
  rowToObject,
  updateSheetRange,
} from "./api";
import { readSheetLink, writeSheetLink } from "./store";

const MAX_APPEND_VALUES = 26;

const sheetField: FieldSpec = {
  name: "sheet",
  type: "string",
  description:
    'Friendly name of the spreadsheet, e.g. "Expenses". mailpilot creates it in your Drive the first time. Literal, never a template.',
  required: true,
  literalOnly: true,
};

const sheetSchema = z
  .string()
  .min(1)
  .max(100)
  .describe(
    'Friendly spreadsheet name, e.g. "Expenses". Created in your Drive on first use.',
  );

const cellValueSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
]);

const headersField: FieldSpec = {
  name: "headers",
  type: "string[]",
  description:
    "Header row written only when the spreadsheet is created (literal), e.g. Date, Merchant, Category, Amount.",
  literalOnly: true,
};

const spreadsheetLinkError = (sheet: string): Error =>
  new Error(
    `No spreadsheet named "${sheet}" has been created yet. Add a row with sheets.append_row first.`,
  );

type GoogleSheets = sheets_v4.Sheets;

async function servicesFrom(ctx: StepContext): Promise<{ sheets: GoogleSheets }> {
  return ctx.get<{ sheets: GoogleSheets }>("google");
}

function expenseConvention(): string {
  return (
    `For expenses use the sheet "${EXPENSE_SHEET}" with headers ` +
    `${EXPENSE_HEADERS.join(", ")} and values in that same order: ` +
    `[Date, Merchant, Category, Amount, Currency, Source, Note]. ` +
    `Category is one of ${EXPENSE_CATEGORIES.join(", ")}; Currency is an ISO code like INR; ` +
    `Date is an ISO date (YYYY-MM-DD).`
  );
}

// ---------------------------------------------------------------------------
// sheets.append_row
// ---------------------------------------------------------------------------

export const appendRowInputSchema = z.object({
  sheet: sheetSchema,
  values: z
    .array(cellValueSchema)
    .min(1)
    .max(MAX_APPEND_VALUES)
    .describe("Cell values for the new row, in column order"),
  headers: z
    .array(z.string().min(1).max(100))
    .max(MAX_APPEND_VALUES)
    .optional()
    .describe("Header row used only when creating the spreadsheet"),
});

export type AppendRowInput = z.infer<typeof appendRowInputSchema>;

export type AppendRowOutput = {
  spreadsheetId: string;
  url: string;
  rowNumber: number;
};

const appendRowOutputFields: FieldSpec[] = [
  { name: "spreadsheetId", type: "string", description: "Spreadsheet id", required: true },
  { name: "url", type: "url", description: "Google Sheets URL", required: true },
  { name: "rowNumber", type: "number", description: "1-based row the values were written to", required: true },
];

export const appendRowAction: ActionDef<AppendRowInput, AppendRowOutput> = {
  type: "sheets.append_row",
  title: "Append a row to a spreadsheet",
  description:
    "Appends one row to a spreadsheet mailpilot created (creating the spreadsheet and its header row on first use). " +
    `${expenseConvention()} ` +
    "Undo clears the row's values but leaves an empty row in the sheet.",
  inputSchema: appendRowInputSchema,
  inputFields: [
    sheetField,
    {
      name: "values",
      type: "object",
      description:
        "Cell values for the new row, in column order (1-26 items; strings, numbers, booleans or null)",
      required: true,
    },
    headersField,
  ],
  outputFields: appendRowOutputFields,
  sideEffect: true,
  undoable: true,
  examples: [
    "log this expense to my Expenses sheet",
    "append this delivery to my Orders spreadsheet",
  ],
  async execute(input, ctx): Promise<StepResult<AppendRowOutput>> {
    const { sheets } = await servicesFrom(ctx);
    const existing = await readSheetLink(ctx.userId, input.sheet);
    const defaultHeaders =
      input.sheet.trim().toLowerCase() === EXPENSE_SHEET.toLowerCase()
        ? [...EXPENSE_HEADERS]
        : undefined;
    const { link, created } = await ensureSpreadsheet(
      sheets,
      input.sheet,
      input.headers ?? defaultHeaders,
      existing,
    );
    if (created) await writeSheetLink(ctx.userId, input.sheet, link);

    const { rowNumber } = await appendSheetRow(sheets, link, input.values);
    const lastColumn = columnLetter(
      Math.max(input.values.length, input.headers?.length ?? 0),
    );
    const range = `${quoteSheetTitle(link.sheetTitle)}!A${rowNumber}:${lastColumn}${rowNumber}`;

    return {
      output: {
        spreadsheetId: link.spreadsheetId,
        url: link.url,
        rowNumber,
      },
      summary: `added row ${rowNumber} to "${input.sheet}"`,
      undoPayload: { spreadsheetId: link.spreadsheetId, range },
    };
  },
  async undo(payload, ctx) {
    const { sheets } = await servicesFrom(ctx);
    const spreadsheetId = requiredString(payload, "spreadsheetId");
    const range = requiredString(payload, "range");
    await clearSheetRange(sheets, spreadsheetId, range);
  },
};

// ---------------------------------------------------------------------------
// sheets.find_rows
// ---------------------------------------------------------------------------

export const findRowsInputSchema = z.object({
  sheet: sheetSchema,
  column: z
    .string()
    .min(1)
    .max(100)
    .describe("Header name to match, e.g. Merchant (literal)"),
  equals: z.string().describe("Value the column must equal"),
});

export type FindRowsInput = z.infer<typeof findRowsInputSchema>;

export type FindRowsOutput = {
  rows: Record<string, string>[];
  count: number;
};

const findRowsOutputFields: FieldSpec[] = [
  {
    name: "rows",
    type: "object[]",
    description: "Matching rows as objects keyed by header name",
    required: true,
  },
  { name: "count", type: "number", description: "Number of matching rows", required: true },
];

export const findRowsAction: ActionDef<FindRowsInput, FindRowsOutput> = {
  type: "sheets.find_rows",
  title: "Find rows in a spreadsheet",
  description:
    "Finds rows whose column equals a value and returns them as header-keyed objects. Read-only.",
  inputSchema: findRowsInputSchema,
  inputFields: [
    sheetField,
    {
      name: "column",
      type: "string",
      description: "Header name to match, e.g. Merchant (literal)",
      required: true,
      literalOnly: true,
    },
    {
      name: "equals",
      type: "string",
      description: "Value the column must equal, usually a template from an earlier step",
      required: true,
    },
  ],
  outputFields: findRowsOutputFields,
  sideEffect: false,
  undoable: false,
  examples: ["find the row for this order in my Orders sheet"],
  async execute(input, ctx): Promise<StepResult<FindRowsOutput>> {
    const { sheets } = await servicesFrom(ctx);
    const link = await readSheetLink(ctx.userId, input.sheet);
    if (!link) {
      return {
        output: { rows: [], count: 0 },
        summary: `no spreadsheet named "${input.sheet}" exists yet`,
      };
    }

    const table = await readSheetTable(sheets, link);
    const column = columnIndex(table.headers, input.column);
    const equals = input.equals.trim();
    const rows = table.rows
      .filter((row) => cellEquals(row[column] ?? "", equals))
      .map((row) => rowToObject(table.headers, row));

    return {
      output: { rows, count: rows.length },
      summary:
        rows.length === 0
          ? `no rows matched ${input.column} = "${input.equals}"`
          : `found ${rows.length} matching ${rows.length === 1 ? "row" : "rows"}`,
    };
  },
};

// ---------------------------------------------------------------------------
// sheets.update_row
// ---------------------------------------------------------------------------

const setSchema = z
  .record(z.string().min(1), cellValueSchema)
  .refine((value) => Object.keys(value).length > 0, {
    message: "set must contain at least one column",
  });

export const updateRowInputSchema = z.object({
  sheet: sheetSchema,
  match: z.object({
    column: z.string().min(1).max(100).describe("Header name to match"),
    equals: z.string().describe("Value the column must equal"),
  }),
  set: setSchema.describe("Header -> new value"),
});

export type UpdateRowInput = z.infer<typeof updateRowInputSchema>;

export type UpdateRowOutput = {
  spreadsheetId: string;
  url: string;
  rowNumber: number;
  updated: boolean;
};

const updateRowOutputFields: FieldSpec[] = [
  { name: "spreadsheetId", type: "string", description: "Spreadsheet id", required: true },
  { name: "url", type: "url", description: "Google Sheets URL", required: true },
  { name: "rowNumber", type: "number", description: "1-based row that was updated (0 when no match)", required: true },
  { name: "updated", type: "boolean", description: "False when no row matched", required: true },
];

export const updateRowAction: ActionDef<UpdateRowInput, UpdateRowOutput> = {
  type: "sheets.update_row",
  title: "Update a row in a spreadsheet",
  description:
    "Finds the first row whose column equals a value and updates the given columns. Undo restores the previous values.",
  inputSchema: updateRowInputSchema,
  inputFields: [
    sheetField,
    {
      name: "match",
      type: "object",
      description: "Match object: { column: header name (literal), equals: value }",
      required: true,
    },
    {
      name: "set",
      type: "object",
      description: "Object of header -> new value to write",
      required: true,
    },
  ],
  outputFields: updateRowOutputFields,
  sideEffect: true,
  undoable: true,
  examples: ["mark the order row as delivered"],
  async execute(input, ctx): Promise<StepResult<UpdateRowOutput>> {
    const { sheets } = await servicesFrom(ctx);
    const link = await readSheetLink(ctx.userId, input.sheet);
    if (!link) throw spreadsheetLinkError(input.sheet);

    const table = await readSheetTable(sheets, link);
    const matchColumn = columnIndex(table.headers, input.match.column);
    const equals = input.match.equals.trim();
    const rowIndex = table.rows.findIndex((row) =>
      cellEquals(row[matchColumn] ?? "", equals),
    );

    if (rowIndex === -1) {
      return {
        output: {
          spreadsheetId: link.spreadsheetId,
          url: link.url,
          rowNumber: 0,
          updated: false,
        },
        summary: `no row matched ${input.match.column} = "${input.match.equals}"`,
        undoPayload: { noop: true },
      };
    }

    const columns = Object.keys(input.set).map((header) => ({
      index: columnIndex(table.headers, header),
      value: input.set[header] ?? null,
    }));
    const first = Math.min(...columns.map((column) => column.index));
    const last = Math.max(...columns.map((column) => column.index));
    const rowNumber = rowIndex + 2; // header is row 1

    const previous = table.rows[rowIndex].slice(first, last + 1);
    const next = [...previous];
    for (const column of columns) next[column.index - first] = cellToText(column.value);

    const range = `${quoteSheetTitle(link.sheetTitle)}!${columnLetter(first + 1)}${rowNumber}:${columnLetter(last + 1)}${rowNumber}`;
    await updateSheetRange(sheets, link.spreadsheetId, range, [next]);

    return {
      output: {
        spreadsheetId: link.spreadsheetId,
        url: link.url,
        rowNumber,
        updated: true,
      },
      summary: `updated row ${rowNumber} in "${input.sheet}"`,
      undoPayload: {
        spreadsheetId: link.spreadsheetId,
        range,
        previousValues: [previous],
      },
    };
  },
  async undo(payload, ctx) {
    const { sheets } = await servicesFrom(ctx);
    if (payload.noop === true) return;
    const spreadsheetId = requiredString(payload, "spreadsheetId");
    const range = requiredString(payload, "range");
    await updateSheetRange(
      sheets,
      spreadsheetId,
      range,
      stringMatrix(payload.previousValues),
    );
  },
};

// ---------------------------------------------------------------------------
// sheets.read_summary
// ---------------------------------------------------------------------------

export const readSummaryInputSchema = z
  .object({
    sheet: sheetSchema,
    groupBy: z
      .string()
      .min(1)
      .max(100)
      .describe("Header to group by, e.g. Category (literal)"),
    sum: z
      .string()
      .min(1)
      .max(100)
      .describe("Numeric header to sum, e.g. Amount (literal)"),
    filterColumn: z
      .string()
      .min(1)
      .max(100)
      .optional()
      .describe('Optional header to filter, e.g. Date (literal)'),
    filterPrefix: z
      .string()
      .optional()
      .describe('Only include rows whose filterColumn starts with this, e.g. "2026-12"'),
  })
  .refine(
    (input) => !input.filterPrefix || Boolean(input.filterColumn),
    { message: "filterPrefix requires filterColumn" },
  );

export type ReadSummaryInput = z.infer<typeof readSummaryInputSchema>;

export type SummaryTotal = { key: string; total: number };

export type ReadSummaryOutput = {
  totals: SummaryTotal[];
  grandTotal: number;
};

const readSummaryOutputFields: FieldSpec[] = [
  {
    name: "totals",
    type: "object[]",
    description: "Group totals: [{ key, total }], largest first",
    required: true,
  },
  { name: "grandTotal", type: "number", description: "Sum of every included row", required: true },
];

export const readSummaryAction: ActionDef<ReadSummaryInput, ReadSummaryOutput> = {
  type: "sheets.read_summary",
  title: "Summarise a spreadsheet column",
  description:
    "Groups rows by one header, sums a numeric header and optionally filters by a prefix " +
    '(e.g. filterColumn "Date", filterPrefix "2026-12" for monthly spending by category). Read-only.',
  inputSchema: readSummaryInputSchema,
  inputFields: [
    sheetField,
    {
      name: "groupBy",
      type: "string",
      description: "Header to group by, e.g. Category (literal)",
      required: true,
      literalOnly: true,
    },
    {
      name: "sum",
      type: "string",
      description: "Numeric header to sum, e.g. Amount (literal)",
      required: true,
      literalOnly: true,
    },
    {
      name: "filterColumn",
      type: "string",
      description: 'Optional header to filter, e.g. Date (literal)',
      literalOnly: true,
    },
    {
      name: "filterPrefix",
      type: "string",
      description: 'Only include rows whose filterColumn starts with this, e.g. "2026-12"',
    },
  ],
  outputFields: readSummaryOutputFields,
  sideEffect: false,
  undoable: false,
  examples: [
    "summarise my spending by category this month",
    "total my expenses by category for December",
  ],
  async execute(input, ctx): Promise<StepResult<ReadSummaryOutput>> {
    const { sheets } = await servicesFrom(ctx);
    const link = await readSheetLink(ctx.userId, input.sheet);
    if (!link) {
      return {
        output: { totals: [], grandTotal: 0 },
        summary: `no spreadsheet named "${input.sheet}" exists yet`,
      };
    }

    const table = await readSheetTable(sheets, link);
    const groupColumn = columnIndex(table.headers, input.groupBy);
    const sumColumn = columnIndex(table.headers, input.sum);
    const filterColumn =
      input.filterColumn !== undefined
        ? columnIndex(table.headers, input.filterColumn)
        : null;
    const prefix = input.filterPrefix?.trim() ?? "";

    const totals = new Map<string, number>();
    let grandTotal = 0;

    for (const row of table.rows) {
      if (filterColumn !== null && prefix) {
        const value = (row[filterColumn] ?? "").trim();
        if (!cellStartsWith(value, prefix)) continue;
      }
      const amount = parseAmount(row[sumColumn]);
      if (amount === null) continue;

      const key = (row[groupColumn] ?? "").trim() || "(blank)";
      totals.set(key, (totals.get(key) ?? 0) + amount);
      grandTotal += amount;
    }

    const sorted = [...totals.entries()]
      .map(([key, total]) => ({ key, total }))
      .sort((a, b) => b.total - a.total || a.key.localeCompare(b.key));

    return {
      output: { totals: sorted, grandTotal },
      summary:
        sorted.length === 0
          ? "no numeric rows matched"
          : `summarised ${sorted.length} ${sorted.length === 1 ? "group" : "groups"}`,
    };
  },
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function requiredString(payload: JsonObject, key: string): string {
  const value = payload[key];
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`Undo payload is missing "${key}"`);
  }
  return value;
}

/** Equality that also understands date cells (serial numbers vs ISO text). */
function cellEquals(cell: string, expected: string): boolean {
  const left = cell.trim();
  const right = expected.trim();
  if (left === right) return true;

  const leftDate = parseSheetDate(left);
  const rightDate = parseSheetDate(right);
  return Boolean(
    leftDate &&
      rightDate &&
      leftDate.year === rightDate.year &&
      leftDate.month === rightDate.month &&
      leftDate.day === rightDate.day,
  );
}

/** Prefix filter that also understands month keys from date cells. */
function cellStartsWith(cell: string, prefix: string): boolean {
  const value = cell.trim();
  if (value.startsWith(prefix)) return true;
  const month = monthKeyOf(value);
  return month !== null && month.startsWith(prefix);
}

function stringMatrix(value: unknown): string[][] {
  if (!Array.isArray(value) || !Array.isArray(value[0])) {
    throw new Error("Undo payload is missing the previous values");
  }
  return (value as unknown[][]).map((row) =>
    row.map((cell) => (cell === null || cell === undefined ? "" : String(cell))),
  );
}

function cellToText(value: string | number | boolean | null): string {
  return value === null ? "" : String(value);
}

export const sheetsActions: ActionDef[] = [
  appendRowAction,
  findRowsAction,
  updateRowAction,
  readSummaryAction,
];
