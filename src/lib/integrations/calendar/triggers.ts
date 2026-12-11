import type { calendar_v3 } from "googleapis";
import { z } from "zod";

import { PRIMARY_CALENDAR_ID } from "@/lib/google/calendar";
import type {
  FieldSpec,
  TriggerDef,
  TriggerEvent,
} from "@/lib/workflow/types";

import {
  CALENDAR_CHANGED_OUTPUT_FIELDS,
  CALENDAR_EVENT_OUTPUT_FIELDS,
  type CalendarEventOutput,
  eventIdFromEvent,
  eventToOutput,
  googleServicesFrom,
  hydrateEvent,
  hydrateEventOrNull,
} from "./shared";

const PAGE_SIZE = 250;
const MAX_CHANGED_PAGES = 4;
const UPCOMING_MAX_RESULTS = 50;

// ---------------------------------------------------------------------------
// Helpers for the (later) polling event producer
// ---------------------------------------------------------------------------

type ListOptions = {
  calendarId?: string;
  maxResults?: number;
};

/**
 * Events from `[from, to)` on one calendar, expanded and ordered by start.
 * `from`/`to` are instants; all-day events are returned with `start.date`.
 */
export async function listUpcomingEvents(
  cal: calendar_v3.Calendar,
  from: Date,
  to: Date,
  options: ListOptions = {},
): Promise<calendar_v3.Schema$Event[]> {
  const maxResults = options.maxResults ?? UPCOMING_MAX_RESULTS;
  const events: calendar_v3.Schema$Event[] = [];
  let pageToken: string | undefined;

  do {
    const res = await cal.events.list({
      calendarId: options.calendarId ?? PRIMARY_CALENDAR_ID,
      timeMin: from.toISOString(),
      timeMax: to.toISOString(),
      singleEvents: true,
      orderBy: "startTime",
      showDeleted: false,
      maxResults: Math.min(Math.max(maxResults - events.length, 1), PAGE_SIZE),
      pageToken,
    });

    events.push(...(res.data.items ?? []));
    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken && events.length < maxResults);

  return events.slice(0, maxResults);
}

/**
 * Events modified at or after `updatedMin`, including cancellations
 * (`status: "cancelled"`). Use the newest event's `updated` value as the next
 * watermark.
 */
export async function listChangedEvents(
  cal: calendar_v3.Calendar,
  updatedMin: Date,
  options: ListOptions = {},
): Promise<calendar_v3.Schema$Event[]> {
  const maxResults = options.maxResults ?? PAGE_SIZE * MAX_CHANGED_PAGES;
  const events: calendar_v3.Schema$Event[] = [];
  let pageToken: string | undefined;
  let page = 0;

  do {
    const res = await cal.events.list({
      calendarId: options.calendarId ?? PRIMARY_CALENDAR_ID,
      updatedMin: updatedMin.toISOString(),
      showDeleted: true,
      singleEvents: true,
      maxResults: Math.min(Math.max(maxResults - events.length, 1), PAGE_SIZE),
      pageToken,
    });

    events.push(...(res.data.items ?? []));
    pageToken = res.data.nextPageToken ?? undefined;
    page += 1;
  } while (
    pageToken &&
    events.length < maxResults &&
    page < MAX_CHANGED_PAGES
  );

  return events.slice(0, maxResults);
}

// ---------------------------------------------------------------------------
// calendar.event_starting_soon
// ---------------------------------------------------------------------------

export const startingSoonConfigSchema = z.object({
  minutesBefore: z
    .number()
    .int()
    .min(5)
    .max(1440)
    .describe("How many minutes before the event starts to fire"),
  calendar: z
    .string()
    .min(1)
    .optional()
    .describe("Calendar id, default `primary`"),
});

export type StartingSoonConfig = z.infer<typeof startingSoonConfigSchema>;

const startingSoonConfigFields: FieldSpec[] = [
  {
    name: "minutesBefore",
    type: "number",
    description: "How many minutes before the event starts to fire",
    required: true,
  },
  {
    name: "calendar",
    type: "string",
    description: "Calendar id, default `primary`",
  },
];

export const eventStartingSoonTrigger: TriggerDef<
  StartingSoonConfig,
  CalendarEventOutput
> = {
  type: "calendar.event_starting_soon",
  title: "Event starting soon",
  description:
    "Starts shortly before an event on your calendar begins, with its title, time, location and meeting link.",
  configSchema: startingSoonConfigSchema,
  configFields: startingSoonConfigFields,
  outputFields: CALENDAR_EVENT_OUTPUT_FIELDS,
  examples: [
    "15 minutes before a meeting starts, send me the join link",
    "an hour before an event, remind me to prepare",
  ],
  matches: () => true,
  hydrate: async (event, ctx) => {
    const apiEvent = await hydrateEvent(event, ctx);
    return eventToOutput(apiEvent);
  },
  sample: async (ctx, limit) => {
    const { calendar } = await googleServicesFrom(ctx);
    const now = ctx.now();
    const to = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const events = await listUpcomingEvents(calendar, now, to, {
      maxResults: clampSampleLimit(limit),
    });

    const samples: TriggerEvent[] = [];
    for (const apiEvent of events) {
      if (!apiEvent.id) continue;
      const occurredAt = apiEvent.start?.dateTime ?? apiEvent.start?.date;
      samples.push({
        userId: ctx.userId,
        triggerType: eventStartingSoonTrigger.type,
        eventId: apiEvent.id,
        ref: { eventId: apiEvent.id, calendarId: PRIMARY_CALENDAR_ID },
        occurredAt: occurredAt
          ? new Date(occurredAt).toISOString()
          : now.toISOString(),
      });
    }
    return samples;
  },
};

// ---------------------------------------------------------------------------
// calendar.event_created
// ---------------------------------------------------------------------------

const noConfigSchema = z.object({});

export const eventCreatedTrigger: TriggerDef<
  Record<string, never>,
  CalendarEventOutput
> = {
  type: "calendar.event_created",
  title: "Event created",
  description:
    "Starts when a new event is added to your calendar (created by you, an invite or another workflow).",
  configSchema: noConfigSchema,
  configFields: [],
  outputFields: CALENDAR_EVENT_OUTPUT_FIELDS,
  examples: ["when a new meeting is added to my calendar, add it to my notes"],
  matches: () => true,
  hydrate: async (event, ctx) => {
    const apiEvent = await hydrateEvent(event, ctx);
    return eventToOutput(apiEvent);
  },
};

// ---------------------------------------------------------------------------
// calendar.event_changed
// ---------------------------------------------------------------------------

export type ChangedEventOutput = CalendarEventOutput & {
  cancelled: boolean;
};

export const eventChangedTrigger: TriggerDef<
  Record<string, never>,
  ChangedEventOutput
> = {
  type: "calendar.event_changed",
  title: "Event changed or cancelled",
  description:
    "Starts when an event on your calendar is edited, moved or cancelled; `cancelled` tells you which.",
  configSchema: noConfigSchema,
  configFields: [],
  outputFields: CALENDAR_CHANGED_OUTPUT_FIELDS,
  examples: [
    "when a meeting is moved, tell me the new time",
    "when a meeting is cancelled, free up my notes",
  ],
  matches: () => true,
  hydrate: async (event, ctx) => {
    const apiEvent = await hydrateEventOrNull(event, ctx);
    if (!apiEvent) {
      return {
        eventId: eventIdFromEvent(event),
        title: "",
        start: "",
        end: "",
        location: "",
        description: "",
        meetingLink: "",
        attendees: [],
        cancelled: true,
      };
    }
    return {
      ...eventToOutput(apiEvent),
      cancelled: apiEvent.status === "cancelled",
    };
  },
};

// ---------------------------------------------------------------------------

function clampSampleLimit(limit: number): number {
  if (!Number.isFinite(limit)) return 10;
  return Math.min(Math.max(Math.trunc(limit), 1), 25);
}

export const calendarTriggers: TriggerDef[] = [
  eventStartingSoonTrigger,
  eventCreatedTrigger,
  eventChangedTrigger,
];
