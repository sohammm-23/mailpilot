import { describe, expect, it, vi } from "vitest";

import type { JsonObject, TriggerEvent } from "@/lib/workflow/types";

import {
  SCHEDULE_TICK_CRON,
  SCHEDULE_TICK_JOB,
  minuteKey,
  tickSchedules,
  type ScheduleAutomation,
  type ScheduleTickDeps,
} from "./schedule-tick";

function automation(
  id: string,
  triggerType: string,
  config: JsonObject,
): ScheduleAutomation {
  return {
    id,
    userId: "user-1",
    triggerType,
    workflow: { version: 2, trigger: { type: triggerType, config }, steps: [] },
  };
}

type Harness = {
  deps: ScheduleTickDeps;
  enqueueEvent: ReturnType<typeof vi.fn>;
  markFired: ReturnType<typeof vi.fn>;
  warn: ReturnType<typeof vi.fn>;
  setNow: (date: Date) => void;
  lastFired: Map<string, string>;
};

function harness(
  automations: ScheduleAutomation[],
  options: { now?: Date; initialFired?: Record<string, string> } = {},
): Harness {
  let now = options.now ?? new Date("2026-06-01T04:00:00.000Z");
  const lastFired = new Map(Object.entries(options.initialFired ?? {}));
  type EnqueueFn = (event: TriggerEvent) => Promise<void>;
  const enqueueEvent = vi.fn<EnqueueFn>(async () => {});
  const markFired = vi.fn(async (a: ScheduleAutomation, minute: string) => {
    lastFired.set(a.id, minute);
  });
  const warn = vi.fn();

  return {
    enqueueEvent,
    markFired,
    warn,
    setNow: (date) => {
      now = date;
    },
    lastFired,
    deps: {
      loadAutomations: async () => automations,
      getLastFired: async (a) => lastFired.get(a.id) ?? null,
      markFired,
      enqueueEvent,
      now: () => now,
      logger: { warn },
    },
  };
}

describe("minuteKey", () => {
  it("floors to the start of the UTC minute", () => {
    expect(minuteKey(new Date("2026-06-01T04:00:42.999Z"))).toBe(
      "2026-06-01T04:00:00.000Z",
    );
    expect(minuteKey(new Date("2026-06-01T04:00:00.000Z"))).toBe(
      "2026-06-01T04:00:00.000Z",
    );
  });
});

describe("tickSchedules", () => {
  it("fires a daily schedule that matches in its own time zone", async () => {
    // 09:30 IST on Monday 2026-06-01.
    const h = harness([
      automation("auto-1", "schedule.daily", {
        time: "09:30",
        timeZone: "Asia/Kolkata",
      }),
    ]);

    const result = await tickSchedules(h.deps);

    expect(result).toEqual({ checked: 1, fired: 1 });
    expect(h.enqueueEvent).toHaveBeenCalledTimes(1);
    const event = h.enqueueEvent.mock.calls[0]![0] as TriggerEvent;
    expect(event).toMatchObject({
      userId: "user-1",
      triggerType: "schedule.daily",
      eventId: "auto-1:2026-06-01T04:00:00.000Z",
      occurredAt: "2026-06-01T04:00:00.000Z",
    });
    expect(event.ref).toMatchObject({
      firedAt: "2026-06-01T04:00:00.000Z",
      localTime: "09:30",
      dayOfWeek: "Monday",
      timeZone: "Asia/Kolkata",
    });
    expect(h.lastFired.get("auto-1")).toBe("2026-06-01T04:00:00.000Z");
  });

  it("does not fire a minute that does not match", async () => {
    const h = harness([
      automation("auto-1", "schedule.daily", {
        time: "09:31",
        timeZone: "Asia/Kolkata",
      }),
    ]);

    expect(await tickSchedules(h.deps)).toEqual({ checked: 1, fired: 0 });
    expect(h.enqueueEvent).not.toHaveBeenCalled();
  });

  it("fires at most once per minute even when ticks overlap", async () => {
    const h = harness([
      automation("auto-1", "schedule.daily", { time: "09:30", timeZone: "Asia/Kolkata" }),
    ]);

    const first = await tickSchedules(h.deps);
    const second = await tickSchedules(h.deps);

    expect(first.fired).toBe(1);
    expect(second.fired).toBe(0);
    expect(h.enqueueEvent).toHaveBeenCalledTimes(1);
  });

  it("fires again in a later minute", async () => {
    const h = harness([
      automation("auto-1", "schedule.cron", { cron: "* * * * *", timeZone: "UTC" }),
    ]);

    await tickSchedules(h.deps);
    h.setNow(new Date("2026-06-01T04:01:00.000Z"));
    const second = await tickSchedules(h.deps);

    expect(second.fired).toBe(1);
    expect(h.enqueueEvent).toHaveBeenCalledTimes(2);
    expect((h.enqueueEvent.mock.calls[1]![0] as TriggerEvent).eventId).toBe(
      "auto-1:2026-06-01T04:01:00.000Z",
    );
  });

  it("skips a minute already recorded in scan_state", async () => {
    const h = harness(
      [
        automation("auto-1", "schedule.cron", {
          cron: "* * * * *",
          timeZone: "UTC",
        }),
      ],
      { initialFired: { "auto-1": "2026-06-01T04:00:00.000Z" } },
    );

    expect(await tickSchedules(h.deps)).toEqual({ checked: 1, fired: 0 });
    expect(h.enqueueEvent).not.toHaveBeenCalled();
    expect(h.markFired).not.toHaveBeenCalled();
  });

  it("handles a weekday that differs between UTC and the local zone", async () => {
    // 00:30 Monday IST is still Sunday 19:00 UTC.
    const h = harness(
      [automation("auto-1", "schedule.weekly", { day: "mon", time: "00:30", timeZone: "Asia/Kolkata" })],
      { now: new Date("2026-05-31T19:00:00.000Z") },
    );

    const result = await tickSchedules(h.deps);
    expect(result.fired).toBe(1);
    const event = h.enqueueEvent.mock.calls[0]![0] as TriggerEvent;
    expect(event.ref).toMatchObject({ localTime: "00:30", dayOfWeek: "Monday" });
  });

  it("only fires the automations that match", async () => {
    const h = harness([
      automation("daily", "schedule.daily", { time: "09:30", timeZone: "Asia/Kolkata" }),
      automation("weekly-fri", "schedule.weekly", {
        day: "fri",
        time: "09:30",
        timeZone: "Asia/Kolkata",
      }),
    ]);

    const result = await tickSchedules(h.deps);

    expect(result).toEqual({ checked: 2, fired: 1 });
    expect(
      (h.enqueueEvent.mock.calls[0]![0] as TriggerEvent).triggerType,
    ).toBe("schedule.daily");
  });

  it("skips invalid configs without breaking the tick", async () => {
    const h = harness([
      automation("broken", "schedule.cron", { cron: "not a cron", timeZone: "UTC" }),
      automation("bad-zone", "schedule.daily", {
        time: "09:30",
        timeZone: "Mars/Olympus",
      }),
    ]);

    const result = await tickSchedules(h.deps);

    expect(result).toEqual({ checked: 2, fired: 0 });
    expect(h.enqueueEvent).not.toHaveBeenCalled();
    expect(h.warn).toHaveBeenCalledTimes(2);
    expect(h.warn).toHaveBeenCalledWith(
      "skipping a schedule with an invalid config",
      expect.objectContaining({ automationId: "broken" }),
    );
  });

  it("exposes a stable job name and per-minute cron", () => {
    expect(SCHEDULE_TICK_JOB).toBe("schedule-tick");
    expect(SCHEDULE_TICK_CRON).toBe("* * * * *");
  });
});
