import type { calendar_v3 } from "googleapis";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import type { AwaitingReplyThread } from "@/lib/integrations/gmail/triggers";
import type { GoogleServices } from "@/lib/integrations/google-services";
import { createRegistry } from "@/lib/workflow/registry";
import type {
  Integration,
  JsonObject,
  TriggerDef,
  Workflow,
} from "@/lib/workflow/types";

import {
  calendarChangeEvents,
  noReplyEvents,
  scanEvents,
  startingSoonEvents,
  type ScanAutomation,
  type ScanEventsDeps,
} from "./scanners";

function triggerDef(type: string, configSchema: z.ZodType<JsonObject>): TriggerDef {
  return {
    type,
    title: type,
    description: type,
    configSchema,
    configFields: [],
    outputFields: [],
    hydrate: async () => ({}),
  };
}

const registry = createRegistry([
  {
    id: "test",
    title: "Test",
    description: "test",
    connection: "google",
    triggers: [
      triggerDef(
        "gmail.no_reply_after",
        z.object({ days: z.number().int().min(1) }),
      ),
      triggerDef(
        "calendar.event_starting_soon",
        z.object({ minutesBefore: z.number().int().min(1) }),
      ),
      triggerDef("calendar.event_created", z.object({})),
      triggerDef("calendar.event_changed", z.object({})),
    ],
    actions: [],
  } satisfies Integration,
]);

function workflow(triggerType: string, config: JsonObject): Workflow {
  return {
    version: 2,
    trigger: { type: triggerType, config },
    steps: [{ id: "s1", type: "filter", input: {} }],
  };
}

function automation(
  id: string,
  triggerType: string,
  config: JsonObject,
): ScanAutomation {
  return { id, userId: "user-1", triggerType, workflow: workflow(triggerType, config) };
}

const NOW = new Date("2026-01-01T12:00:00.000Z");

function calendarEvent(
  overrides: Partial<calendar_v3.Schema$Event> & { id: string },
): calendar_v3.Schema$Event {
  return {
    start: { dateTime: "2026-01-01T12:10:00.000Z" },
    created: "2026-01-01T11:50:00.000Z",
    updated: "2026-01-01T11:50:00.000Z",
    ...overrides,
  };
}

describe("scanner event ids", () => {
  it("uses threadId:days for no-reply events (one per thread per threshold)", () => {
    const threads: AwaitingReplyThread[] = [
      {
        threadId: "t1",
        gmailId: "m1",
        subject: "Hello",
        sentAt: "2025-12-28T10:00:00.000Z",
        waitingDays: 4,
      },
    ];

    expect(noReplyEvents("user-1", 3, threads)).toEqual([
      {
        userId: "user-1",
        triggerType: "gmail.no_reply_after",
        eventId: "t1:3",
        ref: { gmailId: "m1" },
        occurredAt: "2025-12-28T10:00:00.000Z",
      },
    ]);
  });

  it("fires starting-soon events only inside the pre-start window", () => {
    const due = calendarEvent({
      id: "e-due",
      start: { dateTime: "2026-01-01T12:10:00.000Z" },
    });
    const later = calendarEvent({
      id: "e-later",
      start: { dateTime: "2026-01-01T12:20:00.000Z" },
    });
    const past = calendarEvent({
      id: "e-past",
      start: { dateTime: "2026-01-01T11:50:00.000Z" },
    });

    const events = startingSoonEvents("user-1", 15, [due, later, past], NOW);

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      triggerType: "calendar.event_starting_soon",
      eventId: "e-due:2026-01-01T12:10:00.000Z:15",
      ref: { eventId: "e-due", calendarId: "primary" },
    });
  });

  it("distinguishes created, changed and cancelled events with stable ids", () => {
    const lastScan = new Date("2026-01-01T11:45:00.000Z");
    const created = calendarEvent({ id: "e-created" });
    const edited = calendarEvent({
      id: "e-edited",
      created: "2026-01-01T10:00:00.000Z",
      updated: "2026-01-01T11:55:00.000Z",
    });
    const cancelled = calendarEvent({
      id: "e-cancelled",
      status: "cancelled",
      created: "2026-01-01T10:00:00.000Z",
      updated: "2026-01-01T11:56:00.000Z",
    });
    const old = calendarEvent({
      id: "e-old",
      created: "2026-01-01T10:00:00.000Z",
      updated: "2026-01-01T11:40:00.000Z",
    });

    const events = calendarChangeEvents(
      "user-1",
      [created, edited, cancelled, old],
      lastScan,
    );

    expect(events.map((event) => [event.triggerType, event.eventId])).toEqual([
      ["calendar.event_created", "e-created:2026-01-01T11:50:00.000Z"],
      ["calendar.event_changed", "e-edited:2026-01-01T11:55:00.000Z"],
      ["calendar.event_changed", "e-cancelled:2026-01-01T11:56:00.000Z"],
    ]);
  });
});

describe("scanEvents", () => {
  function scanDeps(
    automations: ScanAutomation[],
    overrides: Partial<ScanEventsDeps> = {},
  ) {
    const enqueued: string[] = [];
    const setLastScan = vi.fn();
    const value: ScanEventsDeps = {
      registry,
      loadAutomations: vi.fn(async () => automations),
      getServices: vi.fn(async () => ({
        gmail: {},
        calendar: {},
      }) as unknown as GoogleServices),
      enqueueEvent: vi.fn(async (event) => {
        enqueued.push(`${event.triggerType}:${event.eventId}`);
      }),
      getLastScan: vi.fn(() => null),
      setLastScan,
      now: () => NOW,
      findThreadsAwaitingReply: vi.fn(async () => [
        {
          threadId: "t1",
          gmailId: "m1",
          subject: "Hello",
          sentAt: "2025-12-28T10:00:00.000Z",
          waitingDays: 4,
        },
      ]),
      listUpcomingEvents: vi.fn(async () => [
        calendarEvent({
          id: "e-soon",
          start: { dateTime: "2026-01-01T12:10:00.000Z" },
        }),
      ]),
      listChangedEvents: vi.fn(async () => [
        calendarEvent({ id: "e-created" }),
        calendarEvent({
          id: "e-edited",
          created: "2026-01-01T10:00:00.000Z",
          updated: "2026-01-01T11:55:00.000Z",
        }),
      ]),
      logger: { warn: vi.fn() },
      ...overrides,
    };
    return { deps: value, enqueued, setLastScan };
  }

  it("de-duplicates identical events within one scan and updates the watermark", async () => {
    const { deps, enqueued, setLastScan } = scanDeps([
      automation("a1", "gmail.no_reply_after", { days: 3 }),
      automation("a2", "gmail.no_reply_after", { days: 3 }),
      automation("a3", "calendar.event_starting_soon", { minutesBefore: 15 }),
      automation("a4", "calendar.event_starting_soon", { minutesBefore: 15 }),
      automation("a5", "calendar.event_created", {}),
      automation("a6", "calendar.event_changed", {}),
    ]);

    const result = await scanEvents(deps);

    expect(result).toEqual({ users: 1, dispatched: 4 });
    expect(enqueued).toEqual([
      "gmail.no_reply_after:t1:3",
      "calendar.event_starting_soon:e-soon:2026-01-01T12:10:00.000Z:15",
      "calendar.event_created:e-created:2026-01-01T11:50:00.000Z",
      "calendar.event_changed:e-edited:2026-01-01T11:55:00.000Z",
    ]);
    expect(new Set(enqueued).size).toBe(enqueued.length);
    expect(setLastScan).toHaveBeenCalledWith("user-1", NOW);
  });

  it("produces the same event ids on a second scan (downstream run dedupe)", async () => {
    const automations = [
      automation("a1", "gmail.no_reply_after", { days: 3 }),
      automation("a5", "calendar.event_created", {}),
    ];
    const first = scanDeps(automations);
    const second = scanDeps(automations);

    await scanEvents(first.deps);
    await scanEvents(second.deps);

    expect(second.enqueued).toEqual(first.enqueued);
  });

  it("does not enqueue a changed event when only event_created is automated", async () => {
    const { deps, enqueued } = scanDeps([
      automation("a5", "calendar.event_created", {}),
    ]);

    await scanEvents(deps);

    expect(enqueued).toEqual([
      "calendar.event_created:e-created:2026-01-01T11:50:00.000Z",
    ]);
  });

  it("uses a 15-minute lookback on the first calendar-change scan", async () => {
    const { deps } = scanDeps([automation("a5", "calendar.event_created", {})]);

    await scanEvents(deps);

    expect(deps.listChangedEvents).toHaveBeenCalledWith(
      expect.anything(),
      new Date(NOW.getTime() - 15 * 60 * 1000),
    );
  });
});
