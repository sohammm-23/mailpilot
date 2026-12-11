/**
 * Durable per-user state for the Sheets integration.
 *
 * `drive.file` scope means mailpilot can only see files it created, so a sheet
 * is addressed by the friendly name the user wrote ("Expenses"). The first
 * append for a name creates the spreadsheet and stores this mapping in
 * `scan_state`:
 *
 *   key `sheets:<lowercased name>` -> { spreadsheetId, url, sheetTitle }
 *
 * Scanner watermarks live under `sheets:rows:<lowercased name>`.
 */
import { and, eq } from "drizzle-orm";

import { getDb, type Database } from "@/lib/db";
import { scanState } from "@/lib/db/schema";

export type SheetLink = {
  spreadsheetId: string;
  /** Browser URL of the spreadsheet. */
  url: string;
  /** Tab title inside the spreadsheet, used to build A1 ranges. */
  sheetTitle: string;
};

export function normalizeSheetName(name: string): string {
  return name.trim();
}

/** `Expenses` -> `sheets:expenses`. */
export function sheetLinkKey(name: string): string {
  return `sheets:${normalizeSheetName(name).toLowerCase()}`;
}

/** `Expenses` -> `sheets:rows:expenses`. */
export function sheetRowCountKey(name: string): string {
  return `sheets:rows:${normalizeSheetName(name).toLowerCase()}`;
}

function linkFromValue(value: Record<string, unknown> | undefined): SheetLink | null {
  if (!value) return null;
  const { spreadsheetId, url, sheetTitle } = value;
  if (
    typeof spreadsheetId !== "string" ||
    typeof url !== "string" ||
    typeof sheetTitle !== "string"
  ) {
    return null;
  }
  return { spreadsheetId, url, sheetTitle };
}

export async function readSheetLink(
  userId: string,
  name: string,
  database: Database = getDb(),
): Promise<SheetLink | null> {
  const rows = await database
    .select({ value: scanState.value })
    .from(scanState)
    .where(
      and(
        eq(scanState.user_id, userId),
        eq(scanState.key, sheetLinkKey(name)),
      ),
    )
    .limit(1);

  return linkFromValue(rows[0]?.value);
}

export async function writeSheetLink(
  userId: string,
  name: string,
  link: SheetLink,
  database: Database = getDb(),
): Promise<void> {
  const value: Record<string, unknown> = { ...link };
  await database
    .insert(scanState)
    .values({ user_id: userId, key: sheetLinkKey(name), value })
    .onConflictDoUpdate({
      target: [scanState.user_id, scanState.key],
      set: { value },
    });
}

export async function readSheetRowCount(
  userId: string,
  name: string,
  database: Database = getDb(),
): Promise<number | null> {
  const rows = await database
    .select({ value: scanState.value })
    .from(scanState)
    .where(
      and(
        eq(scanState.user_id, userId),
        eq(scanState.key, sheetRowCountKey(name)),
      ),
    )
    .limit(1);

  const count = rows[0]?.value?.rowCount;
  return typeof count === "number" && Number.isFinite(count) ? count : null;
}

export async function writeSheetRowCount(
  userId: string,
  name: string,
  rowCount: number,
  database: Database = getDb(),
): Promise<void> {
  const value: Record<string, unknown> = { rowCount };
  await database
    .insert(scanState)
    .values({ user_id: userId, key: sheetRowCountKey(name), value })
    .onConflictDoUpdate({
      target: [scanState.user_id, scanState.key],
      set: { value },
    });
}
