import type { calendar_v3 } from "googleapis";
import { z } from "zod";

import { formatDateTimeInZone } from "@/lib/extract/timezone";
import {
  deleteEvent,
  findConflicts,
  getCalendarEvent,
  insertCalendarEvent,
  patchCalendarEvent,
  PRIMARY_CALENDAR_ID,
} from "@/lib/google/calendar";
import type {
  ActionDef,
  FieldSpec,
  JsonObject,
} from "@/lib/workflow/types";

import {
  addDaysToDate,
  daysBetweenDates,
  isValidDateOnly,
  parseDateInput,
  type ParsedDateInput,
} from "./date";
import {
  eventToOutput,
  googleServicesFrom,
  resolveTimeZone,
} from "./shared";
import { listUpcomingEvents } from "./triggers";

const DEFAULT_EVENT_MS = 30 * 60 * 1000;
const DEFAULT_LIST_MAX = 10;
const LIST_MAX_LIMIT = 50;

/** RRULE frequencies accepted by `calendar.create_event.repeat`. */
export const RECURRENCE_FREQUENCIES = [
  "daily",
  "weekly",
  "monthly",
  "yearly",
] as const;

export const RECURRENCE_WEEKDAYS = [
  "MO",
  "TU",
  "WE",
  "TH",
  "FR",
  "SA",
  "SU",
] as const;

const RRULE_FREQUENCY: Record<
  (typeof RECURRENCE_FREQUENCIES)[number],
  string
> = {
  daily: "DAILY",
  weekly: "WEEKLY",
  monthly: "MONTHLY",
  yearly: "YEARLY",
};

const eventIdField: FieldSpec = {
  name: "eventId",
  type: "string",
  description: "Google Calendar event id, usually `{{trigger.eventId}}`",
  required: true,
};

const eventIdSchema = z
  .string()
  .min(1)
  .describe("Google Calendar event id, usually `{{trigger.eventId}}`");

const startField: FieldSpec = {
  name: "start",
  type: "datetime",
  description:
    "Start: ISO date-time with offset, ISO local date-time (user's time zone), or `YYYY-MM-DD` for all-day",
  required: true,
};

const endField: FieldSpec = {
  name: "end",
  type: "datetime",
  description:
    "End: same formats as start. All-day end dates are exclusive (a one-day event ends the next day)",
  required: true,
};

// ---------------------------------------------------------------------------
// Snapshot helpers (undo payloads are plain JSON and persisted)
// ---------------------------------------------------------------------------

type JsonEventTime = {
  date?: string;
  dateTime?: string;
  timeZone?: string;
};

type EventSnapshot = {
  summary?: string | null;
  location?: string | null;
  description?: string | null;
  start?: JsonEventTime | null;
  end?: JsonEventTime | null;
  reminders?: {
    useDefault?: boolean;
    overrides?: { method?: string; minutes?: number }[];
  } | null;
  attendees?: { email?: string; displayName?: string }[];
};

function snapshotTime(
  time: calendar_v3.Schema$EventDateTime | undefined | null,
): JsonEventTime | null {
  if (!time) return null;
  const snapshot: JsonEventTime = {};
  if (time.date) snapshot.date = time.date;
  if (time.dateTime) snapshot.dateTime = time.dateTime;
  if (time.timeZone) snapshot.timeZone = time.timeZone;
  return snapshot;
}

function snapshotEvent(event: calendar_v3.Schema$Event): EventSnapshot {
  const snapshot: EventSnapshot = {
    start: snapshotTime(event.start),
    end: snapshotTime(event.end),
  };
  if (event.summary !== undefined) snapshot.summary = event.summary;
  if (event.location !== undefined) snapshot.location = event.location;
  if (event.description !== undefined) {
    snapshot.description = event.description;
  }
  if (event.reminders) {
    snapshot.reminders = {
      useDefault: event.reminders.useDefault ?? undefined,
      overrides: (event.reminders.overrides ?? []).map((override) => ({
        method: override.method ?? "popup",
        minutes: override.minutes ?? 0,
      })),
    };
  }
  const attendees = (event.attendees ?? [])
    .filter((attendee) => Boolean(attendee.email))
    .map((attendee) => ({
      email: attendee.email ?? undefined,
      displayName: attendee.displayName ?? undefined,
    }));
  if (attendees.length > 0) snapshot.attendees = attendees;
  return snapshot;
}

function snapshotFromPayload(
  payload: JsonObject,
): calendar_v3.Schema$Event {
  const value = payload.snapshot;
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Undo payload is missing the calendar event snapshot");
  }
  return value as unknown as calendar_v3.Schema$Event;
}

function requiredEventId(payload: JsonObject): string {
  const value = payload.eventId;
  if (typeof value !== "string" || value.length === 0) {
    throw new Error("Undo payload is missing the calendar event id");
  }
  return value;
}

// ---------------------------------------------------------------------------
// Date helpers
// ---------------------------------------------------------------------------

function googleTime(
  parsed: ParsedDateInput,
  timeZone: string,
): calendar_v3.Schema$EventDateTime {
  return parsed.allDay
    ? { date: parsed.date }
    : {
        dateTime: formatDateTimeInZone(parsed.instant, timeZone),
        timeZone,
      };
}

function timedDurationMs(event: calendar_v3.Schema$Event): number {
  const start = event.start?.dateTime;
  const end = event.end?.dateTime;
  if (start && end) {
    const duration = new Date(end).getTime() - new Date(start).getTime();
    if (Number.isFinite(duration) && duration > 0) return duration;
  }
  return DEFAULT_EVENT_MS;
}

function allDayDurationDays(event: calendar_v3.Schema$Event): number {
  const start = event.start?.date;
  const end = event.end?.date;
  if (start && end) {
    try {
      return Math.max(1, daysBetweenDates(start, end));
    } catch {
      return 1;
    }
  }
  return 1;
}

// ---------------------------------------------------------------------------
// Recurrence (RRULE) helpers
// ---------------------------------------------------------------------------

/**
 * Repeat rule for a recurring event.
 *
 * Mapped to a single RFC 5545 `RRULE` (Google Calendar's `recurrence` field).
 * `until` and `count` are mutually exclusive (RFC 5545), and `byWeekday` only
 * makes sense for weekly rules.
 */
export const eventRepeatSchema = z
  .object({
    frequency: z
      .enum(RECURRENCE_FREQUENCIES)
      .describe("How often the event repeats"),
    interval: z
      .number()
      .int()
      .min(1)
      .max(12)
      .optional()
      .describe("Repeat every N periods (1-12, default 1)"),
    byWeekday: z
      .array(z.enum(RECURRENCE_WEEKDAYS))
      .min(1)
      .max(7)
      .optional()
      .describe("Weekdays for weekly rules, e.g. [\"MO\", \"WE\"]"),
    until: z
      .string()
      .refine(isValidDateOnly, "until must be a real YYYY-MM-DD date")
      .optional()
      .describe("Last day the event may occur (inclusive, YYYY-MM-DD)"),
    count: z
      .number()
      .int()
      .min(1)
      .max(500)
      .optional()
      .describe("Stop after this many occurrences (1-500)"),
  })
  .superRefine((repeat, ctx) => {
    if (repeat.until !== undefined && repeat.count !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["count"],
        message: "Use either until or count, not both",
      });
    }
    if (repeat.byWeekday !== undefined && repeat.frequency !== "weekly") {
      ctx.addIssue({
        code: "custom",
        path: ["byWeekday"],
        message: "byWeekday is only allowed with a weekly frequency",
      });
    }
  });

export type EventRepeat = z.infer<typeof eventRepeatSchema>;

/**
 * `YYYYMMDD` for all-day events (RFC 5545 requires a DATE `UNTIL` when DTSTART
 * is a date) and `YYYYMMDDT235959Z` for timed events (Google requires a UTC
 * date-time, and UNTIL is inclusive so the last day's occurrence is kept).
 */
function untilRuleValue(until: string, allDay: boolean): string {
  const date = until.replaceAll("-", "");
  return allDay ? date : `${date}T235959Z`;
}

/** Render a repeat rule as the `RRULE:` line Google expects in `recurrence`. */
export function buildRecurrenceRule(
  repeat: EventRepeat,
  allDay: boolean,
): string {
  const parts = [`FREQ=${RRULE_FREQUENCY[repeat.frequency]}`];
  if (repeat.interval !== undefined && repeat.interval > 1) {
    parts.push(`INTERVAL=${repeat.interval}`);
  }
  if (repeat.byWeekday !== undefined && repeat.byWeekday.length > 0) {
    parts.push(`BYDAY=${repeat.byWeekday.join(",")}`);
  }
  if (repeat.count !== undefined) {
    parts.push(`COUNT=${repeat.count}`);
  } else if (repeat.until !== undefined) {
    parts.push(`UNTIL=${untilRuleValue(repeat.until, allDay)}`);
  }
  return `RRULE:${parts.join(";")}`;
}

// ---------------------------------------------------------------------------
// calendar.create_event
// ---------------------------------------------------------------------------

export const createEventInputSchema = z.object({
  title: z.string().min(1).describe("Event title"),
  start: z
    .string()
    .min(1)
    .describe(
      "Start: ISO date-time with offset, ISO local date-time (user's time zone), or `YYYY-MM-DD` for all-day",
    ),
  end: z
    .string()
    .min(1)
    .optional()
    .describe(
      "End (same formats as start). All-day end dates are exclusive. Default: 30 minutes after start",
    ),
  allDay: z
    .boolean()
    .optional()
    .describe("Force an all-day event (start/end become dates)"),
  timeZone: z
    .string()
    .min(1)
    .optional()
    .describe("IANA time zone, default the user's primary calendar time zone"),
  location: z.string().optional().describe("Location text"),
  description: z.string().optional().describe("Event description"),
  reminderMinutes: z
    .array(z.number().int().min(0).max(40320))
    .max(10)
    .optional()
    .describe("Popup reminders, minutes before start, e.g. [10, 60]"),
  repeat: eventRepeatSchema
    .optional()
    .describe(
      "Repeat rule for a recurring event: { frequency, interval?, byWeekday?, until? or count? }",
    ),
});

export type CreateEventInput = z.infer<typeof createEventInputSchema>;

const createEventOutputFields: FieldSpec[] = [
  { name: "eventId", type: "string", description: "Created event id", required: true },
  { name: "htmlLink", type: "url", description: "Google Calendar web link", required: true },
];

export const createEventAction: ActionDef<
  CreateEventInput,
  { eventId: string; htmlLink: string }
> = {
  type: "calendar.create_event",
  title: "Create a calendar event",
  description:
    "Creates an event on your primary calendar. All-day events use exclusive end dates. Undo deletes the event.",
  inputSchema: createEventInputSchema,
  inputFields: [
    { name: "title", type: "string", description: "Event title", required: true },
    startField,
    { ...endField, required: false },
    {
      name: "allDay",
      type: "boolean",
      description: "Force an all-day event (start/end become dates)",
    },
    {
      name: "timeZone",
      type: "string",
      description: "IANA time zone, default the user's primary calendar time zone",
    },
    { name: "location", type: "string", description: "Location text" },
    { name: "description", type: "string", description: "Event description" },
    {
      name: "reminderMinutes",
      type: "object",
      description: "Array of popup reminders in minutes before start, e.g. [10, 60]",
    },
    {
      name: "repeat",
      type: "object",
      description:
        "Repeat rule: { frequency: daily|weekly|monthly|yearly, interval?: 1-12, byWeekday?: MO..SU (weekly only), until?: YYYY-MM-DD or count?: 1-500 } — use until or count, not both",
    },
  ],
  outputFields: createEventOutputFields,
  sideEffect: true,
  undoable: true,
  examples: [
    "add the delivery date from this email to my calendar",
    "create an all-day event on 15 December",
    "book a 30 minute call tomorrow at 4pm with a reminder 10 minutes before",
    "create a yearly birthday event on 12 March",
  ],
  async execute(input, ctx) {
    const { calendar } = await googleServicesFrom(ctx);
    const timeZone = await resolveTimeZone(calendar, input.timeZone);
    const start = parseDateInput(input.start, timeZone);
    const allDay = input.allDay ?? start.allDay;

    const event: calendar_v3.Schema$Event = {
      summary: input.title,
      ...(input.location !== undefined ? { location: input.location } : {}),
      ...(input.description !== undefined
        ? { description: input.description }
        : {}),
    };

    if (allDay) {
      const startDate = start.date;
      const endDate = input.end
        ? parseDateInput(input.end, timeZone).date
        : addDaysToDate(startDate, 1);
      if (daysBetweenDates(startDate, endDate) < 1) {
        throw new Error("End date must be after the start date");
      }
      event.start = { date: startDate };
      event.end = { date: endDate };
    } else {
      const endInstant = input.end
        ? parseDateInput(input.end, timeZone).instant
        : new Date(start.instant.getTime() + DEFAULT_EVENT_MS);
      if (endInstant.getTime() <= start.instant.getTime()) {
        throw new Error("End must be after the start");
      }
      event.start = {
        dateTime: formatDateTimeInZone(start.instant, timeZone),
        timeZone,
      };
      event.end = {
        dateTime: formatDateTimeInZone(endInstant, timeZone),
        timeZone,
      };
    }

    if (input.reminderMinutes && input.reminderMinutes.length > 0) {
      event.reminders = {
        useDefault: false,
        overrides: input.reminderMinutes.map((minutes) => ({
          method: "popup",
          minutes,
        })),
      };
    }

    if (input.repeat) {
      event.recurrence = [buildRecurrenceRule(input.repeat, allDay)];
      // Google expands recurrences in one time zone, so recurring events must
      // carry a `timeZone` on both the start and the end (required even when
      // the wall times are already zoned).
      if (event.start) event.start.timeZone = timeZone;
      if (event.end) event.end.timeZone = timeZone;
    }

    const created = await insertCalendarEvent(calendar, event);
    const repeatNote = input.repeat
      ? `, repeating ${input.repeat.frequency}`
      : "";
    return {
      output: { eventId: created.eventId, htmlLink: created.htmlLink ?? "" },
      summary: allDay
        ? `created all-day event "${input.title}" on ${start.date}${repeatNote}`
        : `created calendar event "${input.title}"${repeatNote}`,
      undoPayload: { eventId: created.eventId },
    };
  },
  async undo(payload, ctx) {
    const { calendar } = await googleServicesFrom(ctx);
    await deleteEvent(calendar, requiredEventId(payload));
  },
};

// ---------------------------------------------------------------------------
// calendar.update_event
// ---------------------------------------------------------------------------

export const updateEventInputSchema = z.object({
  eventId: eventIdSchema,
  title: z.string().min(1).optional().describe("New title"),
  start: z
    .string()
    .min(1)
    .optional()
    .describe("New start (same formats as create_event)"),
  end: z
    .string()
    .min(1)
    .optional()
    .describe("New end (same formats as create_event)"),
  location: z.string().optional().describe("New location"),
  description: z.string().optional().describe("New description"),
});

export type UpdateEventInput = z.infer<typeof updateEventInputSchema>;

export const updateEventAction: ActionDef<
  UpdateEventInput,
  { eventId: string }
> = {
  type: "calendar.update_event",
  title: "Update a calendar event",
  description:
    "Patches an event's title, time, location or description. Undo restores the previous values.",
  inputSchema: updateEventInputSchema,
  inputFields: [
    eventIdField,
    { name: "title", type: "string", description: "New title" },
    { ...startField, required: false, description: "New start (same formats as create_event)" },
    { ...endField, required: false, description: "New end (same formats as create_event)" },
    { name: "location", type: "string", description: "New location" },
    { name: "description", type: "string", description: "New description" },
  ],
  outputFields: [eventIdField],
  sideEffect: true,
  undoable: true,
  examples: [
    "if a meeting moves, update the calendar event",
    "rename the event to the new project name",
  ],
  async execute(input, ctx) {
    const { calendar } = await googleServicesFrom(ctx);
    const timeZone = await resolveTimeZone(calendar);
    const current = await getCalendarEvent(
      calendar,
      input.eventId,
      PRIMARY_CALENDAR_ID,
    );

    const patch: calendar_v3.Schema$Event = {};
    const previous: EventSnapshot = {};

    if (input.title !== undefined) {
      previous.summary = current.summary ?? null;
      patch.summary = input.title;
    }
    if (input.location !== undefined) {
      previous.location = current.location ?? null;
      patch.location = input.location;
    }
    if (input.description !== undefined) {
      previous.description = current.description ?? null;
      patch.description = input.description;
    }

    if (input.start !== undefined) {
      const start = parseDateInput(input.start, timeZone);
      previous.start = snapshotTime(current.start);
      previous.end = snapshotTime(current.end);
      patch.start = googleTime(start, timeZone);

      if (input.end === undefined) {
        // Keep the event's duration when only the start moves.
        patch.end = start.allDay
          ? { date: addDaysToDate(start.date, allDayDurationDays(current)) }
          : {
              dateTime: formatDateTimeInZone(
                new Date(start.instant.getTime() + timedDurationMs(current)),
                timeZone,
              ),
              timeZone,
            };
      }
    }

    if (input.end !== undefined) {
      const end = parseDateInput(input.end, timeZone);
      previous.end = snapshotTime(current.end);
      patch.end = googleTime(end, timeZone);
    }

    if (Object.keys(patch).length === 0) {
      return {
        output: { eventId: input.eventId },
        summary: "nothing to update",
        undoPayload: { noop: true, eventId: input.eventId, snapshot: null },
      };
    }

    await patchCalendarEvent(calendar, input.eventId, patch);
    return {
      output: { eventId: input.eventId },
      summary: `updated calendar event "${patch.summary ?? current.summary ?? input.eventId}"`,
      undoPayload: { eventId: input.eventId, snapshot: previous, noop: false },
    };
  },
  async undo(payload, ctx) {
    const { calendar } = await googleServicesFrom(ctx);
    if (payload.noop === true) return;
    await patchCalendarEvent(
      calendar,
      requiredEventId(payload),
      snapshotFromPayload(payload),
    );
  },
};

// ---------------------------------------------------------------------------
// calendar.move_event
// ---------------------------------------------------------------------------

export const moveEventInputSchema = z.object({
  eventId: eventIdSchema,
  start: z
    .string()
    .min(1)
    .describe("New start (same formats as create_event)"),
  end: z
    .string()
    .min(1)
    .optional()
    .describe("New end; defaults to keeping the event's duration"),
});

export type MoveEventInput = z.infer<typeof moveEventInputSchema>;

export const moveEventAction: ActionDef<
  MoveEventInput,
  { eventId: string; start: string; end: string }
> = {
  type: "calendar.move_event",
  title: "Move a calendar event",
  description:
    "Moves an event to a new start (and end), keeping its duration when end is omitted. Undo restores the old time.",
  inputSchema: moveEventInputSchema,
  inputFields: [
    eventIdField,
    startField,
    {
      ...endField,
      required: false,
      description: "New end; defaults to keeping the event's duration",
    },
  ],
  outputFields: [
    eventIdField,
    { name: "start", type: "datetime", description: "New start", required: true },
    { name: "end", type: "datetime", description: "New end", required: true },
  ],
  sideEffect: true,
  undoable: true,
  examples: ["move my 4pm call to 5pm"],
  async execute(input, ctx) {
    const { calendar } = await googleServicesFrom(ctx);
    const timeZone = await resolveTimeZone(calendar);
    const current = await getCalendarEvent(
      calendar,
      input.eventId,
      PRIMARY_CALENDAR_ID,
    );

    const start = parseDateInput(input.start, timeZone);
    const patch: calendar_v3.Schema$Event = {
      start: googleTime(start, timeZone),
    };

    if (start.allDay) {
      const endDate = input.end
        ? parseDateInput(input.end, timeZone).date
        : addDaysToDate(start.date, allDayDurationDays(current));
      if (daysBetweenDates(start.date, endDate) < 1) {
        throw new Error("End date must be after the start date");
      }
      patch.end = { date: endDate };
    } else {
      const endInstant = input.end
        ? parseDateInput(input.end, timeZone).instant
        : new Date(start.instant.getTime() + timedDurationMs(current));
      if (endInstant.getTime() <= start.instant.getTime()) {
        throw new Error("End must be after the start");
      }
      patch.end = {
        dateTime: formatDateTimeInZone(endInstant, timeZone),
        timeZone,
      };
    }

    const previous: EventSnapshot = {
      start: snapshotTime(current.start),
      end: snapshotTime(current.end),
    };

    await patchCalendarEvent(calendar, input.eventId, patch);
    return {
      output: {
        eventId: input.eventId,
        start: patch.start?.date ?? patch.start?.dateTime ?? "",
        end: patch.end?.date ?? patch.end?.dateTime ?? "",
      },
      summary: `moved calendar event "${current.summary ?? input.eventId}"`,
      undoPayload: { eventId: input.eventId, snapshot: previous },
    };
  },
  async undo(payload, ctx) {
    const { calendar } = await googleServicesFrom(ctx);
    if (payload.noop === true) return;
    await patchCalendarEvent(
      calendar,
      requiredEventId(payload),
      snapshotFromPayload(payload),
    );
  },
};

// ---------------------------------------------------------------------------
// calendar.delete_event
// ---------------------------------------------------------------------------

export const deleteEventInputSchema = z.object({ eventId: eventIdSchema });
export type DeleteEventInput = z.infer<typeof deleteEventInputSchema>;

export const deleteEventAction: ActionDef<
  DeleteEventInput,
  { eventId: string; title: string }
> = {
  type: "calendar.delete_event",
  title: "Delete a calendar event",
  description:
    "Deletes an event from your primary calendar. Undo re-creates the event with its details, but Google assigns a new event id.",
  inputSchema: deleteEventInputSchema,
  inputFields: [eventIdField],
  outputFields: [
    eventIdField,
    { name: "title", type: "string", description: "Title of the deleted event", required: true },
  ],
  sideEffect: true,
  undoable: true,
  examples: ["delete a cancelled meeting from my calendar"],
  async execute(input, ctx) {
    const { calendar } = await googleServicesFrom(ctx);
    const current = await getCalendarEvent(
      calendar,
      input.eventId,
      PRIMARY_CALENDAR_ID,
    );
    const snapshot = snapshotEvent(current);

    await deleteEvent(calendar, input.eventId);
    return {
      output: {
        eventId: input.eventId,
        title: current.summary ?? "",
      },
      summary: `deleted calendar event "${current.summary ?? input.eventId}"`,
      undoPayload: { eventId: input.eventId, snapshot },
    };
  },
  async undo(payload, ctx) {
    const { calendar } = await googleServicesFrom(ctx);
    const snapshot = snapshotFromPayload(payload);
    // Google issues a new id; attendees are restored without notification.
    await insertCalendarEvent(calendar, snapshot);
  },
};

// ---------------------------------------------------------------------------
// calendar.find_conflicts
// ---------------------------------------------------------------------------

export const findConflictsInputSchema = z.object({
  start: z.string().min(1).describe("Range start (date-time or date)"),
  end: z.string().min(1).describe("Range end (date-time or date)"),
});

export type FindConflictsInput = z.infer<typeof findConflictsInputSchema>;

export const findConflictsAction: ActionDef<
  FindConflictsInput,
  { conflicts: { start: string; end: string }[]; hasConflict: boolean }
> = {
  type: "calendar.find_conflicts",
  title: "Check calendar conflicts",
  description:
    "Checks whether a time range overlaps any busy period on your primary calendar.",
  inputSchema: findConflictsInputSchema,
  inputFields: [
    { name: "start", type: "datetime", description: "Range start (date-time or date)", required: true },
    { name: "end", type: "datetime", description: "Range end (date-time or date)", required: true },
  ],
  outputFields: [
    {
      name: "conflicts",
      type: "object[]",
      description: "Busy periods: { start, end } as ISO date-times",
      required: true,
    },
    {
      name: "hasConflict",
      type: "boolean",
      description: "True when at least one busy period overlaps",
      required: true,
    },
  ],
  sideEffect: false,
  undoable: false,
  examples: ["check my calendar for conflicts before booking a call"],
  async execute(input, ctx) {
    const { calendar } = await googleServicesFrom(ctx);
    const timeZone = await resolveTimeZone(calendar);
    const start = parseDateInput(input.start, timeZone).instant;
    const end = parseDateInput(input.end, timeZone).instant;
    if (end.getTime() <= start.getTime()) {
      throw new Error("End must be after the start");
    }

    const busy = await findConflicts(calendar, start, end);
    const conflicts = busy.map((period) => ({
      start: period.start.toISOString(),
      end: period.end.toISOString(),
    }));

    return {
      output: { conflicts, hasConflict: conflicts.length > 0 },
      summary:
        conflicts.length === 0
          ? "the slot is free"
          : `found ${conflicts.length} conflict${
              conflicts.length === 1 ? "" : "s"
            }`,
    };
  },
};

// ---------------------------------------------------------------------------
// calendar.list_events
// ---------------------------------------------------------------------------

export const listEventsInputSchema = z.object({
  from: z.string().min(1).describe("Range start (date-time or date)"),
  to: z.string().min(1).describe("Range end (date-time or date)"),
  max: z
    .number()
    .int()
    .min(1)
    .max(LIST_MAX_LIMIT)
    .optional()
    .describe(`Maximum events (1-${LIST_MAX_LIMIT}, default ${DEFAULT_LIST_MAX})`),
});

export type ListEventsInput = z.infer<typeof listEventsInputSchema>;

export type ListedEvent = {
  eventId: string;
  title: string;
  start: string;
  end: string;
  location: string;
  meetingLink: string;
  allDay: boolean;
};

export const listEventsAction: ActionDef<
  ListEventsInput,
  { events: ListedEvent[] }
> = {
  type: "calendar.list_events",
  title: "List calendar events",
  description:
    "Lists events in a date range on your primary calendar (useful for morning briefings).",
  inputSchema: listEventsInputSchema,
  inputFields: [
    { name: "from", type: "datetime", description: "Range start (date-time or date)", required: true },
    { name: "to", type: "datetime", description: "Range end (date-time or date)", required: true },
    {
      name: "max",
      type: "number",
      description: `Maximum events (1-${LIST_MAX_LIMIT}, default ${DEFAULT_LIST_MAX})`,
    },
  ],
  outputFields: [
    {
      name: "events",
      type: "object[]",
      description:
        "Events: { eventId, title, start, end, location, meetingLink, allDay }",
      required: true,
    },
  ],
  sideEffect: false,
  undoable: false,
  examples: ["list today's meetings for my morning briefing"],
  async execute(input, ctx) {
    const { calendar } = await googleServicesFrom(ctx);
    const timeZone = await resolveTimeZone(calendar);
    const from = parseDateInput(input.from, timeZone).instant;
    const to = parseDateInput(input.to, timeZone).instant;
    if (to.getTime() <= from.getTime()) {
      throw new Error("End must be after the start");
    }

    const events = await listUpcomingEvents(calendar, from, to, {
      maxResults: input.max ?? DEFAULT_LIST_MAX,
    });

    const listed: ListedEvent[] = events.map((event) => {
      const output = eventToOutput(event);
      return {
        eventId: output.eventId,
        title: output.title,
        start: output.start,
        end: output.end,
        location: output.location,
        meetingLink: output.meetingLink,
        allDay: Boolean(event.start?.date),
      };
    });

    return {
      output: { events: listed },
      summary:
        listed.length === 0
          ? "no events in that range"
          : `found ${listed.length} ${
              listed.length === 1 ? "event" : "events"
            }`,
    };
  },
};

export const calendarActions: ActionDef[] = [
  createEventAction,
  updateEventAction,
  moveEventAction,
  deleteEventAction,
  findConflictsAction,
  listEventsAction,
];
