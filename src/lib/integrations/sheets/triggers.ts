import { z } from "zod";

import type {
  FieldSpec,
  StepContext,
  TriggerDef,
  TriggerEvent,
} from "@/lib/workflow/types";

import { readSheetTable, rowToObject } from "./api";
import { readSheetLink, normalizeSheetName } from "./store";

export const NEW_ROW_TRIGGER_TYPE = "sheets.new_row";

export const newRowConfigSchema = z.object({
  sheet: z
    .string()
    .min(1)
    .max(100)
    .describe('Friendly spreadsheet name, e.g. "Expenses" (literal)'),
});

export type NewRowConfig = z.infer<typeof newRowConfigSchema>;

export type NewRowOutput = {
  sheet: string;
  rowNumber: number;
  /** Header -> cell value for the new row. */
  row: Record<string, string>;
};

const newRowConfigFields: FieldSpec[] = [
  {
    name: "sheet",
    type: "string",
    description: 'Friendly spreadsheet name, e.g. "Expenses" (literal)',
    required: true,
    literalOnly: true,
  },
];

export const NEW_ROW_OUTPUT_FIELDS: FieldSpec[] = [
  {
    name: "sheet",
    type: "string",
    description: "Friendly spreadsheet name",
    required: true,
  },
  {
    name: "rowNumber",
    type: "number",
    description: "1-based row number of the new row",
    required: true,
  },
  {
    name: "row",
    type: "object",
    description: "The new row as an object keyed by header name",
    required: true,
    untrusted: true,
  },
];

function sheetFromEvent(event: TriggerEvent): string {
  const value = event.ref.sheet;
  if (typeof value !== "string" || value.length === 0) {
    throw new Error("Sheets trigger event is missing the `sheet` ref");
  }
  return value;
}

function rowNumberFromEvent(event: TriggerEvent): number {
  const value = event.ref.rowNumber;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 2) {
    throw new Error("Sheets trigger event is missing a valid `rowNumber` ref");
  }
  return value;
}

async function hydrateNewRow(
  event: TriggerEvent,
  ctx: StepContext,
): Promise<NewRowOutput> {
  const sheet = sheetFromEvent(event);
  const rowNumber = rowNumberFromEvent(event);
  const { sheets } = await ctx.get<{
    sheets: import("googleapis").sheets_v4.Sheets;
  }>("google");

  const link = await readSheetLink(ctx.userId, sheet);
  if (!link) {
    throw new Error(
      `The spreadsheet "${sheet}" no longer exists or is not accessible to mailpilot`,
    );
  }

  const table = await readSheetTable(sheets, link);
  const row = table.rows[rowNumber - 2];
  if (!row) {
    throw new Error(`Row ${rowNumber} no longer exists in "${sheet}"`);
  }

  return {
    sheet,
    rowNumber,
    row: rowToObject(table.headers, row),
  };
}

export const newRowTrigger: TriggerDef<NewRowConfig, NewRowOutput> = {
  type: NEW_ROW_TRIGGER_TYPE,
  title: "New spreadsheet row",
  description:
    "Starts when rows are added to a spreadsheet mailpilot created (checked every 15 minutes). " +
    "The output includes the row as an object keyed by its header names.",
  configSchema: newRowConfigSchema,
  configFields: newRowConfigFields,
  outputFields: NEW_ROW_OUTPUT_FIELDS,
  examples: [
    "when a new row is added to my Orders sheet, notify me",
    "when a new expense is logged, update my budget",
  ],
  matches(config, event) {
    const refSheet = event.ref.sheet;
    if (typeof refSheet !== "string") return false;
    return (
      normalizeSheetName(config.sheet).toLowerCase() ===
      normalizeSheetName(refSheet).toLowerCase()
    );
  },
  hydrate: hydrateNewRow,
};

export const sheetsTriggers: TriggerDef[] = [newRowTrigger];
