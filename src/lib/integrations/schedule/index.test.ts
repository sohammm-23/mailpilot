import { describe, expect, it } from "vitest";

import type { TriggerEvent } from "@/lib/workflow/types";

import {
  cronScheduleConfigSchema,
  dailyScheduleConfigSchema,
  hydrateSchedule,
  scheduleEventRef,
  scheduleSpecFor,
  scheduleTriggers,
  weeklyScheduleConfigSchema,
} from "./index";

const NOON_IST = new Date("2026-06-01T06:30:00.000Z"); // 12:00 IST, Monday

function event(ref: TriggerEvent["ref"], occurredAt = NOON_IST.toISOString()): TriggerEvent {
  return {
    userId: "user-1",
    triggerType: "schedule.cron",
    eventId: "automation-1:2026-06-01T06:30:00.000Z",
    ref,
    occurredAt,
  };
}

describe("schedule config schemas", () => {
  it("defaults the time zone to UTC", () => {
    expect(cronScheduleConfigSchema.parse({ cron: "0 9 * * *" }).timeZone).toBe("UTC");
    expect(
      dailyScheduleConfigSchema.parse({ time: "09:30" }).timeZone,
    ).toBe("UTC");
    expect(
      weeklyScheduleConfigSchema.parse({ day: "mon", time: "09:30" }).timeZone,
    ).toBe("UTC");
  });

  it("accepts explicit IANA zones", () => {
    expect(
      dailyScheduleConfigSchema.parse({ time: "08:00", timeZone: "Asia/Kolkata" })
        .timeZone,
    ).toBe("Asia/Kolkata");
  });

  it("rejects invalid times, weekdays, zones and cron", () => {
    expect(() => dailyScheduleConfigSchema.parse({ time: "9:30" })).toThrow();
    expect(() => dailyScheduleConfigSchema.parse({ time: "24:00" })).toThrow();
    expect(() => weeklyScheduleConfigSchema.parse({ day: "monday", time: "09:00" })).toThrow();
    expect(() =>
      dailyScheduleConfigSchema.parse({ time: "09:00", timeZone: "Mars/Olympus" }),
    ).toThrow();
    expect(() => cronScheduleConfigSchema.parse({ cron: "0 25 * * *" })).toThrow();
  });
});

describe("scheduleSpecFor", () => {
  it("passes a cron expression through", () => {
    expect(
      scheduleSpecFor("schedule.cron", {
        cron: "15 7 * * 1-5",
        timeZone: "Asia/Kolkata",
      }),
    ).toEqual({ cron: "15 7 * * 1-5", timeZone: "Asia/Kolkata" });
  });

  it("maps daily times to cron", () => {
    expect(scheduleSpecFor("schedule.daily", { time: "09:30" })).toEqual({
      cron: "30 9 * * *",
      timeZone: "UTC",
    });
    expect(
      scheduleSpecFor("schedule.daily", {
        time: "08:05",
        timeZone: "Asia/Kolkata",
        weekdaysOnly: true,
      }),
    ).toEqual({ cron: "5 8 * * 1-5", timeZone: "Asia/Kolkata" });
  });

  it("maps weekly days to cron", () => {
    expect(
      scheduleSpecFor("schedule.weekly", { day: "mon", time: "09:00" }),
    ).toEqual({ cron: "0 9 * * 1", timeZone: "UTC" });
    expect(
      scheduleSpecFor("schedule.weekly", { day: "sun", time: "19:45" }),
    ).toEqual({ cron: "45 19 * * 0", timeZone: "UTC" });
  });

  it("rejects unknown trigger types", () => {
    expect(() => scheduleSpecFor("gmail.new_email", {})).toThrow(
      /not a schedule trigger/,
    );
  });
});

describe("scheduleEventRef + hydrateSchedule", () => {
  it("computes localTime and dayOfWeek from the firing instant", () => {
    const ref = scheduleEventRef(NOON_IST, "Asia/Kolkata");
    expect(ref).toMatchObject({
      firedAt: NOON_IST.toISOString(),
      localTime: "12:00",
      dayOfWeek: "Monday",
      timeZone: "Asia/Kolkata",
    });
  });

  it("hydrates the outputs from the event ref without calling the clock", async () => {
    const trigger = scheduleTriggers.find((t) => t.type === "schedule.daily");
    expect(trigger).toBeDefined();

    const ref = scheduleEventRef(NOON_IST, "Asia/Kolkata");
    const output = await trigger!.hydrate(event(ref), {} as never);
    expect(output).toEqual({
      firedAt: NOON_IST.toISOString(),
      localTime: "12:00",
      dayOfWeek: "Monday",
    });
  });

  it("recomputes missing fields from firedAt", () => {
    const output = hydrateSchedule(
      event({ firedAt: NOON_IST.toISOString(), timeZone: "Asia/Kolkata" }),
    );
    expect(output.localTime).toBe("12:00");
    expect(output.dayOfWeek).toBe("Monday");
  });

  it("exposes firedAt/localTime/dayOfWeek output fields on every trigger", () => {
    for (const trigger of scheduleTriggers) {
      expect(trigger.outputFields.map((field) => field.name)).toEqual([
        "firedAt",
        "localTime",
        "dayOfWeek",
      ]);
      expect(trigger.sample).toBeUndefined();
    }
  });
});
