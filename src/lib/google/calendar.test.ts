import type { calendar_v3 } from "googleapis";
import { describe, expect, it, vi } from "vitest";

import {
  createEvent,
  deleteEvent,
  findConflicts,
  getCalendarEvent,
  getPrimaryTimeZone,
  insertCalendarEvent,
  isNotFoundStatus,
  patchCalendarEvent,
} from "@/lib/google/calendar";

type Mock = ReturnType<typeof vi.fn>;

type CalendarMocks = {
  settingsGet: Mock;
  calendarListGet: Mock;
  freebusyQuery: Mock;
  eventsInsert: Mock;
  eventsDelete: Mock;
  eventsGet: Mock;
  eventsPatch: Mock;
};

function asCalendar(overrides: Partial<CalendarMocks> = {}): {
  cal: calendar_v3.Calendar;
  mocks: CalendarMocks;
} {
  const mocks: CalendarMocks = {
    settingsGet: overrides.settingsGet ?? vi.fn(),
    calendarListGet: overrides.calendarListGet ?? vi.fn(),
    freebusyQuery: overrides.freebusyQuery ?? vi.fn(),
    eventsInsert: overrides.eventsInsert ?? vi.fn(),
    eventsDelete: overrides.eventsDelete ?? vi.fn(),
    eventsGet: overrides.eventsGet ?? vi.fn(),
    eventsPatch: overrides.eventsPatch ?? vi.fn(),
  };

  const cal = {
    settings: { get: mocks.settingsGet },
    calendarList: { get: mocks.calendarListGet },
    freebusy: { query: mocks.freebusyQuery },
    events: {
      insert: mocks.eventsInsert,
      delete: mocks.eventsDelete,
      get: mocks.eventsGet,
      patch: mocks.eventsPatch,
    },
  } as unknown as calendar_v3.Calendar;

  return { cal, mocks };
}

describe("getPrimaryTimeZone", () => {
  it("reads the timezone user setting", async () => {
    const { cal, mocks } = asCalendar({
      settingsGet: vi.fn(async () => ({
        data: { id: "timezone", value: "Europe/London" },
      })),
    });

    await expect(getPrimaryTimeZone(cal)).resolves.toBe("Europe/London");
    expect(mocks.settingsGet).toHaveBeenCalledWith({ setting: "timezone" });
    expect(mocks.calendarListGet).not.toHaveBeenCalled();
  });

  it("falls back to the primary calendarList entry when the setting is empty", async () => {
    const { cal, mocks } = asCalendar({
      settingsGet: vi.fn(async () => ({ data: { id: "timezone" } })),
      calendarListGet: vi.fn(async () => ({
        data: { id: "primary", timeZone: "Asia/Kolkata" },
      })),
    });

    await expect(getPrimaryTimeZone(cal)).resolves.toBe("Asia/Kolkata");
    expect(mocks.calendarListGet).toHaveBeenCalledWith({
      calendarId: "primary",
    });
  });

  it("falls back to UTC when Google returns neither", async () => {
    const { cal } = asCalendar({
      settingsGet: vi.fn(async () => ({ data: { value: "  " } })),
      calendarListGet: vi.fn(async () => ({ data: {} })),
    });

    await expect(getPrimaryTimeZone(cal)).resolves.toBe("UTC");
  });
});

describe("findConflicts", () => {
  const start = new Date("2026-12-15T14:00:00Z");
  const end = new Date("2026-12-15T15:00:00Z");

  it("queries freebusy for primary and maps busy periods to Dates", async () => {
    const freebusyQuery = vi.fn(async () => ({
      data: {
        calendars: {
          primary: {
            busy: [
              {
                start: "2026-12-15T14:15:00Z",
                end: "2026-12-15T14:45:00Z",
              },
            ],
          },
        },
      },
    }));
    const { cal } = asCalendar({ freebusyQuery });

    await expect(findConflicts(cal, start, end)).resolves.toEqual([
      {
        start: new Date("2026-12-15T14:15:00Z"),
        end: new Date("2026-12-15T14:45:00Z"),
      },
    ]);
    expect(freebusyQuery).toHaveBeenCalledWith({
      requestBody: {
        timeMin: start.toISOString(),
        timeMax: end.toISOString(),
        items: [{ id: "primary" }],
      },
    });
  });

  it("returns an empty list for a free slot", async () => {
    const { cal } = asCalendar({
      freebusyQuery: vi.fn(async () => ({
        data: { calendars: { primary: { busy: [] } } },
      })),
    });

    await expect(findConflicts(cal, start, end)).resolves.toEqual([]);
  });

  it("tolerates a missing calendars map and malformed periods", async () => {
    const { cal } = asCalendar({
      freebusyQuery: vi.fn(async () => ({
        data: {
          calendars: {
            primary: {
              busy: [
                { start: "not-a-date", end: "2026-12-15T14:30:00Z" },
                { start: "2026-12-15T14:30:00Z" },
                { end: "2026-12-15T14:30:00Z" },
              ],
            },
          },
        },
      })),
    });

    await expect(findConflicts(cal, start, end)).resolves.toEqual([]);
  });

  it("throws when Google reports an error for the calendar", async () => {
    const { cal } = asCalendar({
      freebusyQuery: vi.fn(async () => ({
        data: {
          calendars: {
            primary: {
              errors: [{ domain: "global", reason: "notFound" }],
            },
          },
        },
      })),
    });

    await expect(findConflicts(cal, start, end)).rejects.toThrow(/notFound/);
  });
});

describe("createEvent", () => {
  it("inserts a timed event on primary using local wall time + timeZone", async () => {
    const eventsInsert = vi.fn(async () => ({
      data: {
        id: "evt_123",
        htmlLink: "https://calendar.google.com/event?eid=evt_123",
      },
    }));
    const { cal } = asCalendar({ eventsInsert });

    await expect(
      createEvent(cal, {
        title: "Interview with Ana",
        // 09:00-10:00 EDT on 2026-07-15.
        start: new Date("2026-07-15T13:00:00Z"),
        end: new Date("2026-07-15T14:00:00Z"),
        timeZone: "America/New_York",
        location: "Google Meet",
        description: "Created by mailpilot from: Interview invitation",
      }),
    ).resolves.toEqual({
      eventId: "evt_123",
      htmlLink: "https://calendar.google.com/event?eid=evt_123",
    });

    expect(eventsInsert).toHaveBeenCalledWith({
      calendarId: "primary",
      requestBody: {
        summary: "Interview with Ana",
        location: "Google Meet",
        description: "Created by mailpilot from: Interview invitation",
        start: {
          dateTime: "2026-07-15T09:00:00",
          timeZone: "America/New_York",
        },
        end: {
          dateTime: "2026-07-15T10:00:00",
          timeZone: "America/New_York",
        },
      },
    });
  });

  it("omits optional fields when they are absent", async () => {
    const eventsInsert = vi.fn(async () => ({ data: { id: "evt_1" } }));
    const { cal } = asCalendar({ eventsInsert });

    await expect(
      createEvent(cal, {
        title: "Standup",
        start: new Date("2026-12-15T14:00:00Z"),
        end: new Date("2026-12-15T14:30:00Z"),
        timeZone: "UTC",
      }),
    ).resolves.toEqual({ eventId: "evt_1", htmlLink: undefined });

    expect(eventsInsert).toHaveBeenCalledWith({
      calendarId: "primary",
      requestBody: {
        summary: "Standup",
        location: undefined,
        description: undefined,
        start: { dateTime: "2026-12-15T14:00:00", timeZone: "UTC" },
        end: { dateTime: "2026-12-15T14:30:00", timeZone: "UTC" },
      },
    });
  });

  it("throws when the response has no event id", async () => {
    const { cal } = asCalendar({
      eventsInsert: vi.fn(async () => ({ data: {} })),
    });

    await expect(
      createEvent(cal, {
        title: "Standup",
        start: new Date("2026-12-15T14:00:00Z"),
        end: new Date("2026-12-15T14:30:00Z"),
        timeZone: "UTC",
      }),
    ).rejects.toThrow(/did not include an id/);
  });
});

describe("deleteEvent", () => {
  it("deletes from the primary calendar", async () => {
    const eventsDelete = vi.fn(async () => ({ data: undefined }));
    const { cal } = asCalendar({ eventsDelete });

    await deleteEvent(cal, "evt_1");

    expect(eventsDelete).toHaveBeenCalledWith({
      calendarId: "primary",
      eventId: "evt_1",
    });
  });

  it("treats 404 and 410 as already deleted", async () => {
    const notFound = Object.assign(new Error("Not Found"), { code: 404 });
    const gone = Object.assign(new Error("Gone"), { response: { status: 410 } });
    const { cal: cal404 } = asCalendar({
      eventsDelete: vi.fn(async () => {
        throw notFound;
      }),
    });
    const { cal: cal410 } = asCalendar({
      eventsDelete: vi.fn(async () => {
        throw gone;
      }),
    });

    await expect(deleteEvent(cal404, "evt_1")).resolves.toBeUndefined();
    await expect(deleteEvent(cal410, "evt_1")).resolves.toBeUndefined();
  });

  it("rethrows other errors", async () => {
    const boom = Object.assign(new Error("boom"), { code: 500 });
    const { cal } = asCalendar({
      eventsDelete: vi.fn(async () => {
        throw boom;
      }),
    });

    await expect(deleteEvent(cal, "evt_1")).rejects.toBe(boom);
  });
});

describe("v2 integration helpers", () => {
  it("isNotFoundStatus recognises 404 and 410 in any error shape", () => {
    expect(isNotFoundStatus({ code: 404 })).toBe(true);
    expect(isNotFoundStatus({ status: 410 })).toBe(true);
    expect(isNotFoundStatus({ response: { status: 404 } })).toBe(true);
    expect(isNotFoundStatus({ code: 500 })).toBe(false);
    expect(isNotFoundStatus(new Error("boom"))).toBe(false);
    expect(isNotFoundStatus(null)).toBe(false);
  });

  it("getCalendarEvent fetches from the requested calendar", async () => {
    const eventsGet = vi.fn(async () => ({ data: { id: "evt_1" } }));
    const { cal } = asCalendar({ eventsGet });

    await expect(
      getCalendarEvent(cal, "evt_1", "team@example.com"),
    ).resolves.toEqual({ id: "evt_1" });
    expect(eventsGet).toHaveBeenCalledWith({
      calendarId: "team@example.com",
      eventId: "evt_1",
    });
  });

  it("patchCalendarEvent never notifies guests", async () => {
    const eventsPatch = vi.fn(async () => ({ data: { id: "evt_1" } }));
    const { cal } = asCalendar({ eventsPatch });

    await patchCalendarEvent(cal, "evt_1", { summary: "New" });

    expect(eventsPatch).toHaveBeenCalledWith({
      calendarId: "primary",
      eventId: "evt_1",
      sendUpdates: "none",
      requestBody: { summary: "New" },
    });
  });

  it("insertCalendarEvent inserts verbatim without notifications", async () => {
    const eventsInsert = vi.fn(async () => ({
      data: { id: "evt_2", htmlLink: "https://calendar.example/evt_2" },
    }));
    const { cal } = asCalendar({ eventsInsert });
    const body = {
      summary: "Restored",
      start: { dateTime: "2026-12-15T14:00:00Z" },
      end: { dateTime: "2026-12-15T15:00:00Z" },
    };

    await expect(insertCalendarEvent(cal, body)).resolves.toEqual({
      eventId: "evt_2",
      htmlLink: "https://calendar.example/evt_2",
    });
    expect(eventsInsert).toHaveBeenCalledWith({
      calendarId: "primary",
      sendUpdates: "none",
      requestBody: body,
    });
  });

  it("insertCalendarEvent throws when Google returns no id", async () => {
    const { cal } = asCalendar({
      eventsInsert: vi.fn(async () => ({ data: {} })),
    });

    await expect(insertCalendarEvent(cal, {})).rejects.toThrow(
      /did not include an id/,
    );
  });
});
