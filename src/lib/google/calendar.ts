import type { calendar_v3 } from "googleapis";

import { formatDateTimeInZone } from "@/lib/extract/timezone";

/** The signed-in user's own calendar. */
export const PRIMARY_CALENDAR_ID = "primary";

export type CalendarEventInput = {
  title: string;
  start: Date;
  end: Date;
  /** IANA zone the wall-clock times below are expressed in. */
  timeZone: string;
  location?: string | null;
  description?: string | null;
};

export type CreatedCalendarEvent = {
  eventId: string;
  htmlLink?: string;
};

export type BusyPeriod = { start: Date; end: Date };

function httpStatus(error: unknown): number | null {
  if (typeof error !== "object" || error === null) return null;
  const candidate = error as {
    code?: unknown;
    status?: unknown;
    response?: { status?: unknown };
  };
  for (const value of [
    candidate.code,
    candidate.status,
    candidate.response?.status,
  ]) {
    const status = Number(value);
    if (Number.isInteger(status) && status > 0) return status;
  }
  return null;
}

/**
 * The user's calendar time zone, as an IANA name.
 *
 * Read from the `timezone` user setting, falling back to the primary
 * calendarList entry, then to UTC if Google returns neither.
 */
export async function getPrimaryTimeZone(
  cal: calendar_v3.Calendar,
): Promise<string> {
  const setting = await cal.settings.get({ setting: "timezone" });
  const fromSetting = setting.data.value?.trim();
  if (fromSetting) return fromSetting;

  const calendar = await cal.calendarList.get({
    calendarId: PRIMARY_CALENDAR_ID,
  });
  const fromCalendar = calendar.data.timeZone?.trim();
  if (fromCalendar) return fromCalendar;

  return "UTC";
}

/**
 * Busy periods on the primary calendar that overlap `[start, end)`.
 * An empty array means the slot is free.
 */
export async function findConflicts(
  cal: calendar_v3.Calendar,
  start: Date,
  end: Date,
): Promise<BusyPeriod[]> {
  const res = await cal.freebusy.query({
    requestBody: {
      timeMin: start.toISOString(),
      timeMax: end.toISOString(),
      items: [{ id: PRIMARY_CALENDAR_ID }],
    },
  });

  const calendar = res.data.calendars?.[PRIMARY_CALENDAR_ID];
  if (calendar?.errors?.length) {
    const reasons = calendar.errors
      .map((error) => error.reason ?? error.domain ?? "unknown error")
      .join(", ");
    throw new Error(`Calendar free/busy query failed: ${reasons}`);
  }

  const busy: BusyPeriod[] = [];
  for (const period of calendar?.busy ?? []) {
    if (!period.start || !period.end) continue;
    const periodStart = new Date(period.start);
    const periodEnd = new Date(period.end);
    if (Number.isNaN(periodStart.getTime())) continue;
    if (Number.isNaN(periodEnd.getTime())) continue;
    busy.push({ start: periodStart, end: periodEnd });
  }
  return busy;
}

/**
 * Create a timed event on the primary calendar. The wall-clock time is sent in
 * `timeZone` (no offset in `dateTime`, as the API allows when `timeZone` is
 * given), so daylight saving is handled by Google rather than by string math.
 */
export async function createEvent(
  cal: calendar_v3.Calendar,
  event: CalendarEventInput,
): Promise<CreatedCalendarEvent> {
  const { timeZone } = event;
  const res = await cal.events.insert({
    calendarId: PRIMARY_CALENDAR_ID,
    requestBody: {
      summary: event.title,
      location: event.location ?? undefined,
      description: event.description ?? undefined,
      start: {
        dateTime: formatDateTimeInZone(event.start, timeZone),
        timeZone,
      },
      end: {
        dateTime: formatDateTimeInZone(event.end, timeZone),
        timeZone,
      },
    },
  });

  const eventId = res.data.id;
  if (!eventId) {
    throw new Error("Calendar event insert response did not include an id");
  }
  return { eventId, htmlLink: res.data.htmlLink ?? undefined };
}

/**
 * Delete an event from the primary calendar. A 404/410 means it is already
 * gone (deleted elsewhere or by a previous undo), so that is not an error.
 */
export async function deleteEvent(
  cal: calendar_v3.Calendar,
  eventId: string,
): Promise<void> {
  try {
    await cal.events.delete({ calendarId: PRIMARY_CALENDAR_ID, eventId });
  } catch (error) {
    const status = httpStatus(error);
    if (status === 404 || status === 410) return;
    throw error;
  }
}

// ---------------------------------------------------------------------------
// v2 integration helpers. Appended for src/lib/integrations/calendar/**; the
// helpers above keep their behaviour for the v1 engine.
// ---------------------------------------------------------------------------

/** True for a 404/410 API response (event deleted or otherwise gone). */
export function isNotFoundStatus(error: unknown): boolean {
  const status = httpStatus(error);
  return status === 404 || status === 410;
}

/** Fetch one event by id. Throws on 404; callers may check `isNotFoundStatus`. */
export async function getCalendarEvent(
  cal: calendar_v3.Calendar,
  eventId: string,
  calendarId: string = PRIMARY_CALENDAR_ID,
): Promise<calendar_v3.Schema$Event> {
  const res = await cal.events.get({ calendarId, eventId });
  return res.data;
}

/**
 * Patch an event. `sendUpdates` is always "none": mailpilot never emails
 * guests, so edits made by workflows never notify anyone.
 */
export async function patchCalendarEvent(
  cal: calendar_v3.Calendar,
  eventId: string,
  patch: calendar_v3.Schema$Event,
  calendarId: string = PRIMARY_CALENDAR_ID,
): Promise<calendar_v3.Schema$Event> {
  const res = await cal.events.patch({
    calendarId,
    eventId,
    sendUpdates: "none",
    requestBody: patch,
  });
  return res.data;
}

/** Insert an event verbatim (used to re-create a deleted event on undo). */
export async function insertCalendarEvent(
  cal: calendar_v3.Calendar,
  event: calendar_v3.Schema$Event,
  calendarId: string = PRIMARY_CALENDAR_ID,
): Promise<CreatedCalendarEvent> {
  const res = await cal.events.insert({
    calendarId,
    sendUpdates: "none",
    requestBody: event,
  });

  const eventId = res.data.id;
  if (!eventId) {
    throw new Error("Calendar event insert response did not include an id");
  }
  return { eventId, htmlLink: res.data.htmlLink ?? undefined };
}
