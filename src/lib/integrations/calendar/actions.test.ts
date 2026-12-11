import { describe, expect, it, vi } from "vitest";

import {
  createEventAction,
  createEventInputSchema,
  deleteEventAction,
  findConflictsAction,
  listEventsAction,
  moveEventAction,
  updateEventAction,
} from "./actions";
import {
  asCalendar,
  calendarEventFixture,
  contextWithCalendar,
} from "./test-support";

describe("calendar.create_event", () => {
  it("creates a timed event with reminders and deletes it on undo", async () => {
    const { cal, mocks } = asCalendar({
      settingsGet: vi.fn(async () => ({
        data: { id: "timezone", value: "Asia/Kolkata" },
      })),
      eventsInsert: vi.fn(async () => ({
        data: {
          id: "evt-new",
          htmlLink: "https://calendar.google.com/event?eid=evt-new",
        },
      })),
      eventsDelete: vi.fn(async () => ({ data: undefined })),
    });
    const ctx = contextWithCalendar(cal);

    const result = await createEventAction.execute(
      {
        title: "Call with Ana",
        start: "2026-12-15T14:00",
        reminderMinutes: [10, 60],
      },
      ctx,
    );

    expect(mocks.eventsInsert).toHaveBeenCalledWith({
      calendarId: "primary",
      sendUpdates: "none",
      requestBody: {
        summary: "Call with Ana",
        start: {
          dateTime: "2026-12-15T14:00:00",
          timeZone: "Asia/Kolkata",
        },
        end: {
          dateTime: "2026-12-15T14:30:00",
          timeZone: "Asia/Kolkata",
        },
        reminders: {
          useDefault: false,
          overrides: [
            { method: "popup", minutes: 10 },
            { method: "popup", minutes: 60 },
          ],
        },
      },
    });
    expect(result.output).toEqual({
      eventId: "evt-new",
      htmlLink: "https://calendar.google.com/event?eid=evt-new",
    });
    expect(result.undoPayload).toEqual({ eventId: "evt-new" });

    await createEventAction.undo!(result.undoPayload!, ctx);
    expect(mocks.eventsDelete).toHaveBeenCalledWith({
      calendarId: "primary",
      eventId: "evt-new",
    });
  });

  it("creates an all-day event with an exclusive end date", async () => {
    const { cal, mocks } = asCalendar({
      eventsInsert: vi.fn(async () => ({ data: { id: "evt-day" } })),
    });

    await createEventAction.execute(
      { title: "Holiday", start: "2026-12-15", timeZone: "Asia/Kolkata" },
      contextWithCalendar(cal),
    );

    const body = mocks.eventsInsert.mock.calls[0][0].requestBody;
    expect(body.start).toEqual({ date: "2026-12-15" });
    expect(body.end).toEqual({ date: "2026-12-16" });
    expect(body.start.dateTime).toBeUndefined();
    // Explicit time zone means the settings call is unnecessary.
    expect(mocks.settingsGet).not.toHaveBeenCalled();
  });

  it("forces all-day when allDay is true, even for a date-time input", async () => {
    const { cal, mocks } = asCalendar({
      eventsInsert: vi.fn(async () => ({ data: { id: "evt-day" } })),
    });

    await createEventAction.execute(
      {
        title: "Launch day",
        start: "2026-12-15T23:30",
        allDay: true,
        timeZone: "Asia/Kolkata",
      },
      contextWithCalendar(cal),
    );

    const body = mocks.eventsInsert.mock.calls[0][0].requestBody;
    expect(body.start).toEqual({ date: "2026-12-15" });
    expect(body.end).toEqual({ date: "2026-12-16" });
  });

  it("uses the user's primary time zone by default", async () => {
    const { cal, mocks } = asCalendar({
      settingsGet: vi.fn(async () => ({
        data: { value: "Europe/London" },
      })),
      eventsInsert: vi.fn(async () => ({ data: { id: "evt-1" } })),
    });

    await createEventAction.execute(
      { title: "Coffee", start: "2026-12-15T09:00", end: "2026-12-15T09:45" },
      contextWithCalendar(cal),
    );

    const body = mocks.eventsInsert.mock.calls[0][0].requestBody;
    expect(body.start.timeZone).toBe("Europe/London");
    expect(body.start.dateTime).toBe("2026-12-15T09:00:00");
    expect(body.end.dateTime).toBe("2026-12-15T09:45:00");
  });

  it("rejects an end before the start", async () => {
    const { cal } = asCalendar({});
    await expect(
      createEventAction.execute(
        {
          title: "Bad",
          start: "2026-12-15T10:00",
          end: "2026-12-15T09:00",
          timeZone: "UTC",
        },
        contextWithCalendar(cal),
      ),
    ).rejects.toThrow(/End must be after/);
  });

  it("creates a yearly all-day recurrence with a time zone on start and end", async () => {
    const { cal, mocks } = asCalendar({
      eventsInsert: vi.fn(async () => ({ data: { id: "evt-bday" } })),
    });

    const result = await createEventAction.execute(
      {
        title: "Mom's birthday",
        start: "2027-03-12",
        allDay: true,
        timeZone: "Asia/Kolkata",
        repeat: { frequency: "yearly" },
      },
      contextWithCalendar(cal),
    );

    const body = mocks.eventsInsert.mock.calls[0][0].requestBody;
    expect(body.recurrence).toEqual(["RRULE:FREQ=YEARLY"]);
    expect(body.start).toEqual({
      date: "2027-03-12",
      timeZone: "Asia/Kolkata",
    });
    expect(body.end).toEqual({
      date: "2027-03-13",
      timeZone: "Asia/Kolkata",
    });
    expect(result.summary).toContain("repeating yearly");
  });

  it("creates a weekly recurrence with weekdays and a count", async () => {
    const { cal, mocks } = asCalendar({
      settingsGet: vi.fn(async () => ({
        data: { value: "Asia/Kolkata" },
      })),
      eventsInsert: vi.fn(async () => ({ data: { id: "evt-standup" } })),
    });

    await createEventAction.execute(
      {
        title: "Standup",
        start: "2026-12-15T09:30",
        repeat: { frequency: "weekly", byWeekday: ["TU", "TH"], count: 8 },
      },
      contextWithCalendar(cal),
    );

    const body = mocks.eventsInsert.mock.calls[0][0].requestBody;
    expect(body.recurrence).toEqual([
      "RRULE:FREQ=WEEKLY;BYDAY=TU,TH;COUNT=8",
    ]);
    expect(body.start.timeZone).toBe("Asia/Kolkata");
    expect(body.end.timeZone).toBe("Asia/Kolkata");
  });

  it("renders until as a date for all-day and a UTC date-time for timed events", async () => {
    const { cal } = asCalendar({
      settingsGet: vi.fn(async () => ({ data: { value: "UTC" } })),
      eventsInsert: vi.fn(async () => ({ data: { id: "evt-until" } })),
    });

    await createEventAction.execute(
      {
        title: "Daily habit",
        start: "2026-12-15",
        timeZone: "UTC",
        repeat: { frequency: "daily", until: "2027-01-31" },
      },
      contextWithCalendar(cal),
    );

    const { cal: timedCal } = asCalendar({
      settingsGet: vi.fn(async () => ({ data: { value: "UTC" } })),
      eventsInsert: vi.fn(async () => ({ data: { id: "evt-until-2" } })),
    });
    const timed = await createEventAction.execute(
      {
        title: "Monthly review",
        start: "2026-12-20T10:00",
        repeat: { frequency: "monthly", until: "2027-06-30" },
      },
      contextWithCalendar(timedCal),
    );

    const timedBody = (
      timedCal.events.insert as unknown as {
        mock: { calls: { requestBody: { recurrence: string[] } }[][] };
      }
    ).mock.calls[0][0].requestBody;
    expect(timedBody.recurrence).toEqual([
      "RRULE:FREQ=MONTHLY;UNTIL=20270630T235959Z",
    ]);
    expect(timed.output.eventId).toBe("evt-until-2");

    const allDayBody = (
      cal.events.insert as unknown as {
        mock: { calls: { requestBody: { recurrence: string[] } }[][] };
      }
    ).mock.calls[0][0].requestBody;
    expect(allDayBody.recurrence).toEqual([
      "RRULE:FREQ=DAILY;UNTIL=20270131",
    ]);
  });

  it("rejects until together with count, and byWeekday outside weekly rules", () => {
    expect(
      createEventInputSchema.safeParse({
        title: "Bad",
        start: "2026-12-15",
        repeat: { frequency: "daily", until: "2027-01-31", count: 5 },
      }).success,
    ).toBe(false);
    expect(
      createEventInputSchema.safeParse({
        title: "Bad",
        start: "2026-12-15",
        repeat: { frequency: "daily", byWeekday: ["MO"] },
      }).success,
    ).toBe(false);
    expect(
      createEventInputSchema.safeParse({
        title: "Fine",
        start: "2026-12-15",
        repeat: { frequency: "weekly", byWeekday: ["MO"], until: "2027-01-31" },
      }).success,
    ).toBe(true);
  });

  it("accepts the documented repeat fields and their bounds", () => {
    expect(
      createEventInputSchema.safeParse({
        title: "Interval clamp",
        start: "2026-12-15",
        repeat: { frequency: "daily", interval: 13 },
      }).success,
    ).toBe(false);
    expect(
      createEventInputSchema.safeParse({
        title: "Count clamp",
        start: "2026-12-15",
        repeat: { frequency: "daily", count: 501 },
      }).success,
    ).toBe(false);
    expect(
      createEventInputSchema.safeParse({
        title: "Invalid until",
        start: "2026-12-15",
        repeat: { frequency: "monthly", until: "2027-02-30" },
      }).success,
    ).toBe(false);
  });
});

describe("calendar.update_event", () => {
  it("patches the changed fields and restores the snapshot on undo", async () => {
    const current = calendarEventFixture({ id: "evt-1", summary: "Old" });
    const { cal, mocks } = asCalendar({
      settingsGet: vi.fn(async () => ({
        data: { value: "Asia/Kolkata" },
      })),
      eventsGet: vi.fn(async () => ({ data: current })),
      eventsPatch: vi.fn(async () => ({ data: {} })),
    });
    const ctx = contextWithCalendar(cal);

    const result = await updateEventAction.execute(
      { eventId: "evt-1", title: "New", start: "2026-12-16T10:00" },
      ctx,
    );

    expect(mocks.eventsPatch).toHaveBeenCalledWith({
      calendarId: "primary",
      eventId: "evt-1",
      sendUpdates: "none",
      requestBody: {
        summary: "New",
        start: {
          dateTime: "2026-12-16T10:00:00",
          timeZone: "Asia/Kolkata",
        },
        end: {
          dateTime: "2026-12-16T10:30:00",
          timeZone: "Asia/Kolkata",
        },
      },
    });
    expect(result.undoPayload).toMatchObject({
      eventId: "evt-1",
      snapshot: {
        summary: "Old",
        start: {
          dateTime: "2026-12-15T14:00:00+05:30",
          timeZone: "Asia/Kolkata",
        },
        end: {
          dateTime: "2026-12-15T14:30:00+05:30",
          timeZone: "Asia/Kolkata",
        },
      },
    });

    await updateEventAction.undo!(result.undoPayload!, ctx);
    expect(mocks.eventsPatch).toHaveBeenLastCalledWith({
      calendarId: "primary",
      eventId: "evt-1",
      sendUpdates: "none",
      requestBody: {
        summary: "Old",
        start: {
          dateTime: "2026-12-15T14:00:00+05:30",
          timeZone: "Asia/Kolkata",
        },
        end: {
          dateTime: "2026-12-15T14:30:00+05:30",
          timeZone: "Asia/Kolkata",
        },
      },
    });
  });

  it("is a no-op when no field is provided", async () => {
    const { cal, mocks } = asCalendar({
      eventsGet: vi.fn(async () => ({ data: calendarEventFixture() })),
      eventsPatch: vi.fn(async () => ({ data: {} })),
    });
    const ctx = contextWithCalendar(cal);

    const result = await updateEventAction.execute({ eventId: "evt-1" }, ctx);
    expect(result.undoPayload).toEqual({
      noop: true,
      eventId: "evt-1",
      snapshot: null,
    });
    expect(mocks.eventsPatch).not.toHaveBeenCalled();

    await updateEventAction.undo!(result.undoPayload!, ctx);
    expect(mocks.eventsPatch).not.toHaveBeenCalled();
  });
});

describe("calendar.move_event", () => {
  it("keeps the duration and restores the old time on undo", async () => {
    const current = calendarEventFixture({
      id: "evt-1",
      start: {
        dateTime: "2026-12-15T14:00:00+05:30",
        timeZone: "Asia/Kolkata",
      },
      end: {
        dateTime: "2026-12-15T15:00:00+05:30",
        timeZone: "Asia/Kolkata",
      },
    });
    const { cal, mocks } = asCalendar({
      settingsGet: vi.fn(async () => ({
        data: { value: "Asia/Kolkata" },
      })),
      eventsGet: vi.fn(async () => ({ data: current })),
      eventsPatch: vi.fn(async () => ({ data: {} })),
    });
    const ctx = contextWithCalendar(cal);

    const result = await moveEventAction.execute(
      { eventId: "evt-1", start: "2026-12-16T09:00" },
      ctx,
    );

    expect(mocks.eventsPatch).toHaveBeenCalledWith({
      calendarId: "primary",
      eventId: "evt-1",
      sendUpdates: "none",
      requestBody: {
        start: {
          dateTime: "2026-12-16T09:00:00",
          timeZone: "Asia/Kolkata",
        },
        end: {
          dateTime: "2026-12-16T10:00:00",
          timeZone: "Asia/Kolkata",
        },
      },
    });
    expect(result.output).toEqual({
      eventId: "evt-1",
      start: "2026-12-16T09:00:00",
      end: "2026-12-16T10:00:00",
    });

    await moveEventAction.undo!(result.undoPayload!, ctx);
    const undoPatch = mocks.eventsPatch.mock.calls[1][0].requestBody;
    expect(undoPatch).toEqual({
      start: {
        dateTime: "2026-12-15T14:00:00+05:30",
        timeZone: "Asia/Kolkata",
      },
      end: {
        dateTime: "2026-12-15T15:00:00+05:30",
        timeZone: "Asia/Kolkata",
      },
    });
  });

  it("moves an all-day event and keeps its day count", async () => {
    const current = calendarEventFixture({
      start: { date: "2026-12-15" },
      end: { date: "2026-12-17" },
    });
    const { cal } = asCalendar({
      settingsGet: vi.fn(async () => ({ data: { value: "UTC" } })),
      eventsGet: vi.fn(async () => ({ data: current })),
      eventsPatch: vi.fn(async () => ({ data: {} })),
    });

    const result = await moveEventAction.execute(
      { eventId: "evt-1", start: "2026-12-20" },
      contextWithCalendar(cal),
    );

    expect(result.output.start).toBe("2026-12-20");
    expect(result.output.end).toBe("2026-12-22");
  });
});

describe("calendar.delete_event", () => {
  it("deletes the event and re-creates the snapshot on undo", async () => {
    const current = calendarEventFixture({
      id: "evt-1",
      reminders: {
        useDefault: false,
        overrides: [{ method: "popup", minutes: 10 }],
      },
      attendees: [{ email: "ana@example.com", displayName: "Ana" }],
    });
    const { cal, mocks } = asCalendar({
      eventsGet: vi.fn(async () => ({ data: current })),
      eventsDelete: vi.fn(async () => ({ data: undefined })),
      eventsInsert: vi.fn(async () => ({ data: { id: "evt-restored" } })),
    });
    const ctx = contextWithCalendar(cal);

    const result = await deleteEventAction.execute(
      { eventId: "evt-1" },
      ctx,
    );

    expect(mocks.eventsDelete).toHaveBeenCalledWith({
      calendarId: "primary",
      eventId: "evt-1",
    });
    expect(result.output).toEqual({ eventId: "evt-1", title: "Standup" });

    await deleteEventAction.undo!(result.undoPayload!, ctx);

    expect(mocks.eventsInsert).toHaveBeenCalledWith({
      calendarId: "primary",
      sendUpdates: "none",
      requestBody: {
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
        reminders: {
          useDefault: false,
          overrides: [{ method: "popup", minutes: 10 }],
        },
        attendees: [{ email: "ana@example.com", displayName: "Ana" }],
      },
    });
  });
});

describe("calendar.find_conflicts", () => {
  it("reports busy periods in the range", async () => {
    const { cal } = asCalendar({
      freebusyQuery: vi.fn(async () => ({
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
      })),
    });

    const result = await findConflictsAction.execute(
      {
        start: "2026-12-15T14:00:00Z",
        end: "2026-12-15T15:00:00Z",
      },
      contextWithCalendar(cal),
    );

    expect(result.output).toEqual({
      conflicts: [
        {
          start: "2026-12-15T14:15:00.000Z",
          end: "2026-12-15T14:45:00.000Z",
        },
      ],
      hasConflict: true,
    });
  });

  it("reports a free slot", async () => {
    const { cal } = asCalendar({
      freebusyQuery: vi.fn(async () => ({
        data: { calendars: { primary: { busy: [] } } },
      })),
    });

    const result = await findConflictsAction.execute(
      { start: "2026-12-15T14:00:00Z", end: "2026-12-15T15:00:00Z" },
      contextWithCalendar(cal),
    );

    expect(result.output).toEqual({ conflicts: [], hasConflict: false });
  });
});

describe("calendar.list_events", () => {
  it("lists events with all-day detection", async () => {
    const { cal, mocks } = asCalendar({
      eventsList: vi.fn(async () => ({
        data: {
          items: [
            calendarEventFixture({ id: "evt-1" }),
            calendarEventFixture({
              id: "evt-2",
              summary: "Holiday",
              start: { date: "2026-12-16" },
              end: { date: "2026-12-17" },
            }),
          ],
        },
      })),
    });

    const result = await listEventsAction.execute(
      {
        from: "2026-12-15T00:00:00Z",
        to: "2026-12-17T00:00:00Z",
        max: 5,
      },
      contextWithCalendar(cal),
    );

    expect(mocks.eventsList).toHaveBeenCalledWith({
      calendarId: "primary",
      timeMin: "2026-12-15T00:00:00.000Z",
      timeMax: "2026-12-17T00:00:00.000Z",
      singleEvents: true,
      orderBy: "startTime",
      showDeleted: false,
      maxResults: 5,
      pageToken: undefined,
    });
    expect(result.output.events).toEqual([
      {
        eventId: "evt-1",
        title: "Standup",
        start: "2026-12-15T14:00:00+05:30",
        end: "2026-12-15T14:30:00+05:30",
        location: "Meet",
        meetingLink: "",
        allDay: false,
      },
      {
        eventId: "evt-2",
        title: "Holiday",
        start: "2026-12-16",
        end: "2026-12-17",
        location: "Meet",
        meetingLink: "",
        allDay: true,
      },
    ]);
  });
});
