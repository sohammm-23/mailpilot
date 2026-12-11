import type { calendar_v3 } from "googleapis";

import { isValidTimeZone } from "@/lib/extract/timezone";
import {
  getCalendarEvent,
  getPrimaryTimeZone,
  isNotFoundStatus,
  PRIMARY_CALENDAR_ID,
} from "@/lib/google/calendar";
import type { GoogleServices } from "@/lib/integrations/google-services";
import type {
  FieldSpec,
  StepContext,
  TriggerEvent,
} from "@/lib/workflow/types";

/** Output shared by the Calendar triggers. */
export type CalendarEventOutput = {
  eventId: string;
  title: string;
  /** ISO date-time, or `YYYY-MM-DD` for all-day events. */
  start: string;
  end: string;
  location: string;
  /** Event description. Untrusted third-party text. */
  description: string;
  /** Google Meet / conference URL, or an empty string. */
  meetingLink: string;
  /** Attendee display names (falling back to their email addresses). */
  attendees: string[];
};

export const CALENDAR_EVENT_OUTPUT_FIELDS: FieldSpec[] = [
  { name: "eventId", type: "string", description: "Google Calendar event id", required: true },
  { name: "title", type: "string", description: "Event summary/title", required: true, untrusted: true },
  {
    name: "start",
    type: "datetime",
    description: "Start as an ISO date-time, or `YYYY-MM-DD` for all-day events",
    required: true,
  },
  {
    name: "end",
    type: "datetime",
    description: "End as an ISO date-time, or `YYYY-MM-DD` for all-day events (exclusive)",
    required: true,
  },
  { name: "location", type: "string", description: "Event location, or an empty string", required: true, untrusted: true },
  {
    name: "description",
    type: "string",
    description: "Event description, or an empty string",
    required: true,
    untrusted: true,
  },
  {
    name: "meetingLink",
    type: "url",
    description: "Google Meet / conference URL, or an empty string",
    required: true,
  },
  {
    name: "attendees",
    type: "string[]",
    description: "Attendee names (or email addresses)",
    required: true,
  },
];

/** `event_changed` adds a cancellation flag (deleted events hydrate as cancelled). */
export const CALENDAR_CHANGED_OUTPUT_FIELDS: FieldSpec[] = [
  ...CALENDAR_EVENT_OUTPUT_FIELDS,
  {
    name: "cancelled",
    type: "boolean",
    description: "True when the event was cancelled/deleted",
    required: true,
  },
];

/** Read the Google clients for this run. */
export async function googleServicesFrom(
  ctx: StepContext,
): Promise<GoogleServices> {
  return ctx.get<GoogleServices>("google");
}

function eventTime(
  time: calendar_v3.Schema$EventDateTime | undefined,
): string {
  return time?.dateTime ?? time?.date ?? "";
}

function meetingLink(event: calendar_v3.Schema$Event): string {
  if (event.hangoutLink) return event.hangoutLink;
  const video = (event.conferenceData?.entryPoints ?? []).find(
    (entryPoint) => entryPoint.entryPointType === "video",
  );
  return video?.uri ?? "";
}

/** Map an API event resource into the trigger output shape. */
export function eventToOutput(
  event: calendar_v3.Schema$Event,
): CalendarEventOutput {
  return {
    eventId: event.id ?? "",
    title: event.summary ?? "",
    start: eventTime(event.start),
    end: eventTime(event.end),
    location: event.location ?? "",
    description: event.description ?? "",
    meetingLink: meetingLink(event),
    attendees: (event.attendees ?? [])
      .map((attendee) => attendee.displayName?.trim() || attendee.email || "")
      .filter((value): value is string => value.length > 0),
  };
}

/** Calendar id carried by a trigger ref (producer-set), default `primary`. */
export function calendarIdFromEvent(event: TriggerEvent): string {
  const value = event.ref.calendarId;
  return typeof value === "string" && value.length > 0
    ? value
    : PRIMARY_CALENDAR_ID;
}

/** Event id carried by a trigger ref. */
export function eventIdFromEvent(event: TriggerEvent): string {
  const value = event.ref.eventId;
  if (typeof value !== "string" || value.length === 0) {
    throw new Error("Calendar trigger event is missing the `eventId` ref");
  }
  return value;
}

/** Fetch one event for a trigger. */
export async function hydrateEvent(
  event: TriggerEvent,
  ctx: StepContext,
): Promise<calendar_v3.Schema$Event> {
  const { calendar } = await googleServicesFrom(ctx);
  return getCalendarEvent(
    calendar,
    eventIdFromEvent(event),
    calendarIdFromEvent(event),
  );
}

/**
 * Like `hydrateEvent`, but a deleted event resolves to `null` instead of
 * throwing (used by `event_changed` so cancellations are observable).
 */
export async function hydrateEventOrNull(
  event: TriggerEvent,
  ctx: StepContext,
): Promise<calendar_v3.Schema$Event | null> {
  try {
    return await hydrateEvent(event, ctx);
  } catch (error) {
    if (isNotFoundStatus(error)) return null;
    throw error;
  }
}

/** Use the requested zone when valid, else the user's primary time zone. */
export async function resolveTimeZone(
  calendar: calendar_v3.Calendar,
  requested?: string,
): Promise<string> {
  const trimmed = requested?.trim();
  if (trimmed) {
    if (!isValidTimeZone(trimmed)) {
      throw new RangeError(`Unknown time zone "${requested}"`);
    }
    return trimmed;
  }
  return getPrimaryTimeZone(calendar);
}
