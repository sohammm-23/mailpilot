/**
 * Calendar scan watermark.
 *
 * `calendar.event_created` / `event_changed` need "changes since the last
 * scan". There is no suitable column on `google_accounts` today (adding one is
 * a schema change outside this task), so the watermark lives in worker memory:
 *
 * - a restart re-scans the last 15-minute window instead of losing events;
 * - duplicate delivery is harmless because every event has a stable `eventId`
 *   and `workflow_runs` is unique on `(automation_id, event_id)`.
 *
 * If a durable watermark is wanted later, add `google_accounts.last_scan_at`
 * and swap the two functions below.
 */
export const CALENDAR_SCAN_INTERVAL_MS = 15 * 60 * 1000;

const lastScanByUser = new Map<string, Date>();

export function getLastCalendarScan(userId: string): Date | null {
  return lastScanByUser.get(userId) ?? null;
}

export function setLastCalendarScan(userId: string, at: Date): void {
  lastScanByUser.set(userId, at);
}

/** Test helper: forget every remembered watermark. */
export function resetCalendarScanState(): void {
  lastScanByUser.clear();
}
