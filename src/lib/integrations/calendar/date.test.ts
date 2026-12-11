import { describe, expect, it } from "vitest";

import {
  addDaysToDate,
  daysBetweenDates,
  formatDateInZone,
  isValidDateOnly,
  parseDateInput,
} from "./date";

describe("parseDateInput", () => {
  it("interprets a local date-time in Asia/Kolkata", () => {
    const parsed = parseDateInput("2026-12-15T14:00", "Asia/Kolkata");

    expect(parsed.allDay).toBe(false);
    expect(parsed.date).toBe("2026-12-15");
    expect(parsed.instant.toISOString()).toBe("2026-12-15T08:30:00.000Z");
  });

  it("honours an explicit offset and derives the zoned date", () => {
    const parsed = parseDateInput(
      "2026-12-15T23:30:00+05:30",
      "Asia/Kolkata",
    );

    expect(parsed.allDay).toBe(false);
    expect(parsed.date).toBe("2026-12-15");
    expect(parsed.instant.toISOString()).toBe("2026-12-15T18:00:00.000Z");
  });

  it("maps a date-only value to midnight in the user's zone", () => {
    const parsed = parseDateInput("2026-12-15", "Asia/Kolkata");

    expect(parsed.allDay).toBe(true);
    expect(parsed.date).toBe("2026-12-15");
    expect(parsed.instant.toISOString()).toBe("2026-12-14T18:30:00.000Z");
  });

  it("treats a skipped DST wall time the same way as zonedLocalToDate", () => {
    // 02:30 does not exist on 2026-03-08 in New York; it shifts to 03:30 EDT.
    const parsed = parseDateInput(
      "2026-03-08T02:30",
      "America/New_York",
    );

    expect(parsed.instant.toISOString()).toBe("2026-03-08T07:30:00.000Z");
    expect(parsed.date).toBe("2026-03-08");
  });

  it("picks the earlier instant for an ambiguous DST wall time", () => {
    const parsed = parseDateInput(
      "2026-11-01T01:30",
      "America/New_York",
    );

    expect(parsed.instant.toISOString()).toBe("2026-11-01T05:30:00.000Z");
  });

  it("rejects impossible dates and malformed input", () => {
    expect(() => parseDateInput("2026-02-30", "UTC")).toThrow(RangeError);
    expect(() => parseDateInput("tomorrow", "UTC")).toThrow(RangeError);
    expect(() => parseDateInput("", "UTC")).toThrow(RangeError);
    expect(() => parseDateInput("2026-12-15T14:00", "Not/AZone")).toThrow(
      /Unknown time zone/,
    );
  });
});

describe("date helpers", () => {
  it("validates date-only values", () => {
    expect(isValidDateOnly("2026-02-28")).toBe(true);
    expect(isValidDateOnly("2026-02-30")).toBe(false);
    expect(isValidDateOnly("2026-2-3")).toBe(false);
  });

  it("adds days across month and year boundaries", () => {
    expect(addDaysToDate("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDaysToDate("2026-02-28", 1)).toBe("2026-03-01");
    expect(addDaysToDate("2026-12-15", -1)).toBe("2026-12-14");
  });

  it("counts whole days between dates", () => {
    expect(daysBetweenDates("2026-12-15", "2026-12-16")).toBe(1);
    expect(daysBetweenDates("2026-12-15", "2026-12-15")).toBe(0);
    expect(daysBetweenDates("2026-12-15", "2026-12-13")).toBe(-2);
  });

  it("formats an instant as a date in a zone", () => {
    expect(
      formatDateInZone(new Date("2026-12-14T20:00:00Z"), "Asia/Kolkata"),
    ).toBe("2026-12-15");
    expect(
      formatDateInZone(new Date("2026-12-14T20:00:00Z"), "America/New_York"),
    ).toBe("2026-12-14");
  });
});
