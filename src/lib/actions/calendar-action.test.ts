import type { calendar_v3 } from "googleapis";
import { describe, expect, it, vi } from "vitest";

import type { LLMProvider } from "@/lib/llm/types";

import { approveAction } from "./approve";
import { createCalendarEventExecutor } from "./calendar-action";
import { runActions } from "./runner";
import { createFakeStore, createMockGmail, makeEmail } from "./test-support";
import { ActionStateError } from "./types";

type Mock = ReturnType<typeof vi.fn>;

function fakeLlm(response: unknown): {
  llm: LLMProvider;
  calls: unknown[];
} {
  const calls: unknown[] = [];
  return {
    calls,
    llm: {
      id: "fake",
      async generateJSON<T>(opts: {
        schema: import("zod").ZodType<T>;
        messages: unknown;
        temperature?: number;
      }): Promise<T> {
        calls.push(opts);
        return opts.schema.parse(response);
      },
    },
  };
}

function eventResponse(overrides: Record<string, unknown> = {}) {
  return {
    isEvent: true,
    title: "Interview with Ana",
    start: "2026-12-15T14:00",
    end: "2026-12-15T15:00",
    timeZone: "UTC",
    location: "Google Meet",
    meetingLink: null,
    confidence: 0.95,
    ...overrides,
  };
}

function fakeCalendar(
  overrides: {
    settingsGet?: Mock;
    freebusyQuery?: Mock;
    eventsInsert?: Mock;
    eventsDelete?: Mock;
  } = {},
): {
  calendar: calendar_v3.Calendar;
  settingsGet: Mock;
  freebusyQuery: Mock;
  eventsInsert: Mock;
  eventsDelete: Mock;
} {
  const settingsGet =
    overrides.settingsGet ?? vi.fn(async () => ({ data: { value: "UTC" } }));
  const freebusyQuery =
    overrides.freebusyQuery ??
    vi.fn(async () => ({ data: { calendars: { primary: { busy: [] } } } }));
  const eventsInsert =
    overrides.eventsInsert ?? vi.fn(async () => ({ data: { id: "evt_1" } }));
  const eventsDelete =
    overrides.eventsDelete ?? vi.fn(async () => ({ data: {} }));

  const calendar = {
    settings: { get: settingsGet },
    freebusy: { query: freebusyQuery },
    events: { insert: eventsInsert, delete: eventsDelete },
  } as unknown as calendar_v3.Calendar;

  return { calendar, settingsGet, freebusyQuery, eventsInsert, eventsDelete };
}

function context(
  calendar: calendar_v3.Calendar,
  llm: LLMProvider,
  gmail = createMockGmail().gmail,
) {
  return {
    userId: "user-1",
    email: makeEmail({ subject: "Interview invitation" }),
    gmail,
    automationId: "automation-1",
    calendar,
    llm,
  };
}

describe("create_calendar_event executor", () => {
  it("extracts, checks conflicts, and creates the event", async () => {
    const { calendar, settingsGet, freebusyQuery, eventsInsert } =
      fakeCalendar();
    const { llm } = fakeLlm(eventResponse());

    const result = await createCalendarEventExecutor.execute(
      { type: "create_calendar_event" },
      context(calendar, llm),
    );

    expect(result.undoPayload).toEqual({ eventId: "evt_1" });
    expect(result.summary).toContain("created calendar event");
    expect(settingsGet).toHaveBeenCalledWith({ setting: "timezone" });
    expect(freebusyQuery).toHaveBeenCalledWith({
      requestBody: {
        timeMin: "2026-12-15T14:00:00.000Z",
        timeMax: "2026-12-15T15:00:00.000Z",
        items: [{ id: "primary" }],
      },
    });
    expect(eventsInsert).toHaveBeenCalledTimes(1);
    expect(eventsInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        calendarId: "primary",
        requestBody: expect.objectContaining({
          summary: "Interview with Ana",
        }),
      }),
    );
  });

  it("mentions conflicts but still creates the event", async () => {
    const { calendar, eventsInsert } = fakeCalendar({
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
    const { llm } = fakeLlm(eventResponse());

    const result = await createCalendarEventExecutor.execute(
      { type: "create_calendar_event" },
      context(calendar, llm),
    );

    expect(result.summary).toContain("conflicts with 1 existing event");
    expect(eventsInsert).toHaveBeenCalledTimes(1);
  });

  it("throws a state error with no meeting details when extraction returns null", async () => {
    const { calendar, eventsInsert } = fakeCalendar();
    const { llm } = fakeLlm(eventResponse({ isEvent: false }));

    await expect(
      createCalendarEventExecutor.execute(
        { type: "create_calendar_event" },
        context(calendar, llm),
      ),
    ).rejects.toThrow(/no meeting details found in this email/);
    expect(eventsInsert).not.toHaveBeenCalled();
  });

  it("requires a calendar and an LLM provider", async () => {
    await expect(
      createCalendarEventExecutor.execute(
        { type: "create_calendar_event" },
        {
          userId: "user-1",
          email: makeEmail(),
          gmail: createMockGmail().gmail,
          automationId: null,
        },
      ),
    ).rejects.toBeInstanceOf(ActionStateError);
  });

  it("undo deletes the created event", async () => {
    const { calendar, eventsDelete } = fakeCalendar();

    await createCalendarEventExecutor.undo?.(
      { eventId: "evt_1" },
      { userId: "user-1", gmail: createMockGmail().gmail, calendar },
    );

    expect(eventsDelete).toHaveBeenCalledWith({
      calendarId: "primary",
      eventId: "evt_1",
    });
  });

  it("undo without an event id is a state error", async () => {
    const { calendar } = fakeCalendar();

    await expect(
      createCalendarEventExecutor.undo?.(
        {},
        { userId: "user-1", gmail: createMockGmail().gmail, calendar },
      ),
    ).rejects.toBeInstanceOf(ActionStateError);
  });

  it("approved calendar actions execute with calendar + llm deps", async () => {
    const store = createFakeStore();
    const { gmail } = createMockGmail();
    const { calendar, eventsInsert } = fakeCalendar();
    const { llm } = fakeLlm(eventResponse());

    const [pending] = await runActions(
      {
        userId: "user-1",
        automationId: "automation-1",
        mode: "approve",
        email: makeEmail(),
        actions: [{ type: "create_calendar_event" }],
        reasons: ["AI: yes"],
      },
      { store, gmail },
    );

    const result = await approveAction(pending.actionLogId ?? "", "user-1", {
      store,
      gmail,
      calendar,
      llm,
    });

    expect(result.status).toBe("done");
    expect(eventsInsert).toHaveBeenCalledTimes(1);
    expect(store.logs[0]).toMatchObject({
      status: "done",
      undoPayload: { eventId: "evt_1" },
    });
  });
});
