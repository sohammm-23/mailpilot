/**
 * Durable per-user Drive folder mapping.
 *
 * `drive.file` means only files mailpilot created are visible, so folders are
 * addressed by name. `drive:folder:<lowercased name>` holds the created id and
 * makes `drive.create_folder` idempotent.
 */
import { and, eq } from "drizzle-orm";

import { getDb, type Database } from "@/lib/db";
import { scanState } from "@/lib/db/schema";

export type DriveFolder = {
  folderId: string;
  name: string;
  url: string;
};

export function normalizeFolderName(name: string): string {
  return name.trim();
}

export function driveFolderKey(name: string): string {
  return `drive:folder:${normalizeFolderName(name).toLowerCase()}`;
}

export async function readDriveFolder(
  userId: string,
  name: string,
  database: Database = getDb(),
): Promise<DriveFolder | null> {
  const rows = await database
    .select({ value: scanState.value })
    .from(scanState)
    .where(
      and(
        eq(scanState.user_id, userId),
        eq(scanState.key, driveFolderKey(name)),
      ),
    )
    .limit(1);

  const value = rows[0]?.value;
  if (!value) return null;
  const { folderId, url } = value;
  if (typeof folderId !== "string" || typeof url !== "string") return null;
  return {
    folderId,
    name: normalizeFolderName(name),
    url,
  };
}

export async function writeDriveFolder(
  userId: string,
  name: string,
  folder: DriveFolder,
  database: Database = getDb(),
): Promise<void> {
  const value: Record<string, unknown> = {
    folderId: folder.folderId,
    url: folder.url,
  };
  await database
    .insert(scanState)
    .values({ user_id: userId, key: driveFolderKey(name), value })
    .onConflictDoUpdate({
      target: [scanState.user_id, scanState.key],
      set: { value },
    });
}
