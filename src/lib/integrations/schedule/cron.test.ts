import { describe, expect, it } from "vitest";

import {
  InvalidCronError,
  cronMatchesAt,
  dayOfWeekName,
  formatLocalTime,
  isValidTimeZone,
  matchesCron,
  parseCron,
  zonedParts,
  type CronMatchState,
} from "./cron";

function state(overrides: Partial<CronMatchState> = {}): CronMatchState {
  return {
    minute: 0,
    hour: 0,
    dayOfMonth: 1,
    month: 1,
    dayOfWeek: 4,
    ...overrides,
  };
}

function matches(expression: string, overrides: Partial<CronMatchState> = {}) {
  return matchesCron(parseCron(expression), state(overrides));
}

describe("parseCron", () => {
  it("parses wildcards for every field", () => {
    const parsed = parseCron("* * * * *");
    expect(parsed.minutes.size).toBe(60);
    expect(parsed.hours.size).toBe(24);
    expect(parsed.daysOfMonth.size).toBe(31);
    expect(parsed.months.size).toBe(12);
    expect(parsed.daysOfWeek.size).toBe(7);
    expect(parsed.dayOfMonthRestricted).toBe(false);
    expect(parsed.dayOfWeekRestricted).toBe(false);
  });

  it("parses steps", () => {
    const parsed = parseCron("*/15 */6 * * *");
    expect([...parsed.minutes].sort((a, b) => a - b)).toEqual([0, 15, 30, 45]);
    expect([...parsed.hours].sort((a, b) => a - b)).toEqual([0, 6, 12, 18]);
  });

  it("parses ranges, lists and range steps", () => {
    const parsed = parseCron("0 9-17/2 * * 1-5");
    expect([...parsed.hours].sort((a, b) => a - b)).toEqual([9, 11, 13, 15, 17]);
    expect([...parsed.daysOfWeek].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);

    const list = parseCron("1,3,5-7 * * * *");
    expect([...list.minutes].sort((a, b) => a - b)).toEqual([1, 3, 5, 6, 7]);
  });

  it("parses 'value/step' as 'value to max'", () => {
    const parsed = parseCron("5/20 * * * *");
    expect([...parsed.minutes].sort((a, b) => a - b)).toEqual([5, 25, 45]);
  });

  it("accepts month and weekday names, case-insensitively", () => {
    const parsed = parseCron("0 8 1 jan,JUL *");
    expect([...parsed.months].sort((a, b) => a - b)).toEqual([1, 7]);

    const weekdays = parseCron("0 8 * * Mon-FRI");
    expect([...weekdays.daysOfWeek].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);
  });

  it("treats 7 as Sunday", () => {
    const parsed = parseCron("0 0 * * 7");
    expect(parsed.daysOfWeek.has(0)).toBe(true);
    expect(parsed.daysOfWeek.has(7)).toBe(false);

    const both = parseCron("0 0 * * 0,7");
    expect([...both.daysOfWeek]).toEqual([0]);
  });

  it("marks day fields as restricted only when they are not wildcards", () => {
    expect(parseCron("0 0 */1 * *").dayOfMonthRestricted).toBe(false);
    expect(parseCron("0 0 1 * *").dayOfMonthRestricted).toBe(true);
    expect(parseCron("0 0 * * 1").dayOfWeekRestricted).toBe(true);
  });

  it.each([
    ["* * * *", "5 fields"],
    ["60 * * * *", "between 0 and 59"],
    ["* 24 * * *", "between 0 and 23"],
    ["0 0 0 * *", "between 1 and 31"],
    ["0 0 32 * *", "between 1 and 31"],
    ["0 0 * 13 *", "between 1 and 12"],
    ["0 0 * * 8", "between 0 and 7"],
    ["*/0 * * * *", "valid step"],
    ["5-1 * * * *", "starts after it ends"],
    ["x * * * *", "not a valid minute value"],
    ["0 0 * * funday", "not a valid day of week value"],
    ["0 0 * * 1,,2", "Empty list item"],
  ])("rejects %s", (expression, message) => {
    expect(() => parseCron(expression)).toThrow(InvalidCronError);
    expect(() => parseCron(expression)).toThrow(new RegExp(message, "i"));
  });
});

describe("matchesCron", () => {
  it("matches a specific minute and hour", () => {
    expect(matches("30 9 * * *", { minute: 30, hour: 9 })).toBe(true);
    expect(matches("30 9 * * *", { minute: 30, hour: 10 })).toBe(false);
    expect(matches("30 9 * * *", { minute: 31, hour: 9 })).toBe(false);
  });

  it("matches every value for a wildcard field", () => {
    expect(matches("* * * * *", { minute: 59, hour: 23 })).toBe(true);
  });

  it("uses OR semantics when both day-of-month and day-of-week are restricted", () => {
    // "midnight on the 1st, or any Monday"
    expect(matches("0 0 1 * mon", { dayOfMonth: 1, dayOfWeek: 2 })).toBe(true);
    expect(matches("0 0 1 * mon", { dayOfMonth: 2, dayOfWeek: 1 })).toBe(true);
    expect(matches("0 0 1 * mon", { dayOfMonth: 2, dayOfWeek: 2 })).toBe(false);
  });

  it("uses AND semantics when only one day field is restricted", () => {
    expect(matches("0 0 15 * *", { dayOfMonth: 15, dayOfWeek: 0 })).toBe(true);
    expect(matches("0 0 15 * *", { dayOfMonth: 14, dayOfWeek: 0 })).toBe(false);
    expect(matches("0 0 * * mon", { dayOfMonth: 15, dayOfWeek: 1 })).toBe(true);
    expect(matches("0 0 * * mon", { dayOfMonth: 15, dayOfWeek: 2 })).toBe(false);
  });

  it("honours weekdaysOnly-style Monday to Friday schedules", () => {
    const expression = "0 9 * * 1-5";
    const at9 = { hour: 9, minute: 0 };
    expect(matches(expression, { ...at9, dayOfWeek: 1 })).toBe(true);
    expect(matches(expression, { ...at9, dayOfWeek: 5 })).toBe(true);
    expect(matches(expression, { ...at9, dayOfWeek: 6 })).toBe(false);
    expect(matches(expression, { ...at9, dayOfWeek: 0 })).toBe(false);
  });
});

describe("time zones", () => {
  const instant = new Date("2026-01-01T00:30:00.000Z");

  it("breaks an instant into local parts", () => {
    expect(zonedParts(instant, "UTC")).toMatchObject({
      year: 2026,
      month: 1,
      dayOfMonth: 1,
      hour: 0,
      minute: 30,
      dayOfWeek: 4,
    });

    // UTC+05:30
    expect(zonedParts(instant, "Asia/Kolkata")).toMatchObject({
      year: 2026,
      month: 1,
      dayOfMonth: 1,
      hour: 6,
      minute: 0,
      dayOfWeek: 4,
    });

    // UTC-05:00, still the previous evening.
    expect(zonedParts(instant, "America/New_York")).toMatchObject({
      year: 2025,
      month: 12,
      dayOfMonth: 31,
      hour: 19,
      minute: 30,
      dayOfWeek: 3,
    });
  });

  it("matches cron expressions in the requested zone", () => {
    const at1813 = new Date("2026-06-01T13:00:00.000Z"); // 18:30 IST
    expect(cronMatchesAt("30 18 * * *", at1813, "Asia/Kolkata")).toBe(true);
    expect(cronMatchesAt("30 18 * * *", at1813, "UTC")).toBe(false);
    expect(cronMatchesAt("0 13 * * *", at1813, "UTC")).toBe(true);
  });

  it("handles DST transitions via Intl", () => {
    // 2026-03-08 is the US spring-forward day; 07:30Z is 03:30 EDT.
    expect(zonedParts(new Date("2026-03-08T07:30:00.000Z"), "America/New_York")).toMatchObject({
      hour: 3,
      minute: 30,
      dayOfMonth: 8,
    });
  });

  it("validates time zone names", () => {
    expect(isValidTimeZone("Asia/Kolkata")).toBe(true);
    expect(isValidTimeZone("UTC")).toBe(true);
    expect(isValidTimeZone("Mars/Olympus")).toBe(false);
    expect(() => zonedParts(instant, "Mars/Olympus")).toThrow(/valid IANA/);
  });
});

describe("formatting helpers", () => {
  it("formats local time and weekday names", () => {
    expect(formatLocalTime({ hour: 9, minute: 5 })).toBe("09:05");
    expect(formatLocalTime({ hour: 23, minute: 59 })).toBe("23:59");
    expect(dayOfWeekName(0)).toBe("Sunday");
    expect(dayOfWeekName(6)).toBe("Saturday");
    expect(dayOfWeekName(7)).toBe("Sunday");
  });
});
