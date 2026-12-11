import type { calendar_v3 } from "googleapis";
import { vi } from "vitest";

import type { GoogleServices } from "@/lib/integrations/google-services";
import type { ConnectionKind, StepContext } from "@/lib/workflow/types";

type Mock = ReturnType<typeof vi.fn>;

export type CalendarMocks = {
  settingsGet: Mock;
  calendarListGet: Mock;
  freebusyQuery: Mock;
  eventsGet: Mock;
  eventsInsert: Mock;
  eventsPatch: Mock;
  eventsDelete: Mock;
  eventsList: Mock;
};

export function asCalendar(
  overrides: Partial<CalendarMocks> = {},
): { cal: calendar_v3.Calendar; mocks: CalendarMocks } {
  const mocks: CalendarMocks = {
    settingsGet:
      overrides.settingsGet ??
      vi.fn(async () => ({ data: { id: "timezone", value: "UTC" } })),
    calendarListGet:
      overrides.calendarListGet ??
      vi.fn(async () => ({ data: { id: "primary", timeZone: "UTC" } })),
    freebusyQuery: overrides.freebusyQuery ?? vi.fn(),
    eventsGet: overrides.eventsGet ?? vi.fn(),
    eventsInsert: overrides.eventsInsert ?? vi.fn(),
    eventsPatch: overrides.eventsPatch ?? vi.fn(),
    eventsDelete: overrides.eventsDelete ?? vi.fn(),
    eventsList: overrides.eventsList ?? vi.fn(),
  };

  const cal = {
    settings: { get: mocks.settingsGet },
    calendarList: { get: mocks.calendarListGet },
    freebusy: { query: mocks.freebusyQuery },
    events: {
      get: mocks.eventsGet,
      insert: mocks.eventsInsert,
      patch: mocks.eventsPatch,
      delete: mocks.eventsDelete,
      list: mocks.eventsList,
    },
  } as unknown as calendar_v3.Calendar;

  return { cal, mocks };
}

export function contextWithCalendar(
  cal: calendar_v3.Calendar,
  now = new Date("2026-12-15T12:00:00Z"),
): StepContext {
  const services: Partial<GoogleServices> = { calendar: cal };
  return {
    userId: "user-1",
    automationId: "auto-1",
    eventId: "event-1",
    getLlm: () => Promise.reject(new Error("LLM is not available in tests")),
    get: async <T>(connection: ConnectionKind): Promise<T> => {
      if (connection !== "google") {
        throw new Error(`Unexpected connection "${connection}"`);
      }
      return services as T;
    },
    now: () => now,
    dryRun: false,
  };
}

export function calendarEventFixture(
  overrides: calendar_v3.Schema$Event = {},
): calendar_v3.Schema$Event {
  return {
    id: "evt-1",
    summary: "Standup",
    location: "Meet",
    description: "Daily sync",
    start: {
      dateTime: "2026-12-15T14:00:00+05:30",
      timeZone: "Asia/Kolkata",
    },
    end: {
      dateTime: "2026-12-15T14:30:00+05:30",
      timeZone: "Asia/Kolkata",
    },
    ...overrides,
  };
}
