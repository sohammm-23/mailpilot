/**
 * `sheets.new_row` scanner.
 *
 * There is no push notification for Sheets, so every 15 minutes we compare the
 * current data-row count with the watermark in `scan_state`
 * (`sheets:rows:<name>`). New rows each become one TriggerEvent; dispatch then
 * fans out to every workflow watching that sheet. The first scan only records a
 * baseline so existing rows are not replayed.
 */
import { createHash } from "node:crypto";

import type { GoogleServices } from "@/lib/integrations/google-services";
import type { TriggerEvent } from "@/lib/workflow/types";

import { readSheetValues } from "./api";
import type { SheetLink } from "./store";
import { NEW_ROW_TRIGGER_TYPE } from "./triggers";

export const SHEETS_SCAN_INTERVAL_MS = 15 * 60 * 1000;

export type SheetWatch = {
  automationId: string;
  sheet: string;
};

export type ScanNewRowsDeps = {
  /** Enabled `sheets.new_row` automations for this user. */
  loadWatches(userId: string): Promise<SheetWatch[]>;
  getServices(userId: string): Promise<GoogleServices>;
  getLink(userId: string, sheet: string): Promise<SheetLink | null>;
  getLastRowCount(userId: string, sheet: string): Promise<number | null>;
  setLastRowCount(userId: string, sheet: string, count: number): Promise<void>;
  enqueueEvent(event: TriggerEvent): Promise<void>;
  /** Injectable for tests; defaults to a `values.get` read. */
  readRows?(
    sheets: GoogleServices["sheets"],
    link: SheetLink,
  ): Promise<string[][]>;
  now?(): Date;
};

export type ScanNewRowsResult = {
  sheets: number;
  newRows: number;
};

/** Stable id: same row contents at the same position fires once. */
export function newRowEventId(
  spreadsheetId: string,
  rowNumber: number,
  row: string[],
): string {
  const hash = createHash("sha256")
    .update(JSON.stringify(row))
    .digest("hex")
    .slice(0, 12);
  return `${spreadsheetId}:${rowNumber}:${hash}`;
}

export async function scanNewRows(
  userId: string,
  deps: ScanNewRowsDeps,
): Promise<ScanNewRowsResult> {
  const now = deps.now?.() ?? new Date();
  const readRows = deps.readRows ?? readSheetValues;

  const watches = await deps.loadWatches(userId);
  const sheets = new Map<string, string>();
  for (const watch of watches) {
    const name = watch.sheet.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (!sheets.has(key)) sheets.set(key, name);
  }

  if (sheets.size === 0) return { sheets: 0, newRows: 0 };

  let servicesPromise: Promise<GoogleServices> | null = null;
  const services = (): Promise<GoogleServices> => {
    servicesPromise ??= deps.getServices(userId);
    return servicesPromise;
  };

  let scanned = 0;
  let newRows = 0;

  for (const name of sheets.values()) {
    const link = await deps.getLink(userId, name);
    if (!link) continue;

    const { sheets: api } = await services();
    const values = await readRows(api, link);
    const count = Math.max(0, values.length - 1);
    const baseline = await deps.getLastRowCount(userId, name);

    if (baseline === null || count <= baseline) {
      // First scan (baseline only), unchanged, or rows were removed.
      if (baseline !== count) await deps.setLastRowCount(userId, name, count);
      continue;
    }

    for (let index = baseline; index < count; index += 1) {
      const row = values[index + 1] ?? [];
      const rowNumber = index + 2; // header is row 1
      await deps.enqueueEvent({
        userId,
        triggerType: NEW_ROW_TRIGGER_TYPE,
        eventId: newRowEventId(link.spreadsheetId, rowNumber, row),
        ref: { sheet: name, rowNumber },
        occurredAt: now.toISOString(),
      });
      newRows += 1;
    }

    await deps.setLastRowCount(userId, name, count);
    scanned += 1;
  }

  return { sheets: scanned, newRows };
}
