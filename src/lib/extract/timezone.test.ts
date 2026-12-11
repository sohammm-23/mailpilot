import { describe, expect, it } from "vitest";

import {
  formatDateTimeInZone,
  isValidTimeZone,
  zoneOffsetMs,
  zonedLocalToDate,
} from "@/lib/extract/timezone";

describe("isValidTimeZone", () => {
  it("accepts IANA names and rejects garbage", () => {
    expect(isValidTimeZone("America/New_York")).toBe(true);
    expect(isValidTimeZone("Asia/Kolkata")).toBe(true);
    expect(isValidTimeZone("Europe/London")).toBe(true);
    expect(isValidTimeZone("Mars/Olympus_Mons")).toBe(false);
    expect(isValidTimeZone("")).toBe(false);
  });
});

describe("zoneOffsetMs", () => {
  it("reports fractional-hour offsets and DST shifts", () => {
    expect(
      zoneOffsetMs(new Date("2026-01-15T00:00:00Z"), "Asia/Kolkata"),
    ).toBe(5.5 * 60 * 60 * 1000);
    expect(
      zoneOffsetMs(new Date("2026-01-15T00:00:00Z"), "Europe/London"),
    ).toBe(0);
    expect(
      zoneOffsetMs(new Date("2026-07-15T00:00:00Z"), "Europe/London"),
    ).toBe(60 * 60 * 1000);
  });
});

describe("zonedLocalToDate", () => {
  it("returns the exact instant for a fixed half-hour offset", () => {
    const instant = zonedLocalToDate("2026-12-15T14:00", "Asia/Kolkata");
    expect(instant.toISOString()).toBe("2026-12-15T08:30:00.000Z");
  });

  it("uses GMT in a London winter and BST in a London summer", () => {
    expect(
      zonedLocalToDate("2026-12-15T14:00", "Europe/London").toISOString(),
    ).toBe("2026-12-15T14:00:00.000Z");
    expect(
      zonedLocalToDate("2026-07-15T14:00", "Europe/London").toISOString(),
    ).toBe("2026-07-15T13:00:00.000Z");
  });

  it("handles a normal New York winter and summer time", () => {
    expect(
      zonedLocalToDate("2026-01-15T09:00", "America/New_York").toISOString(),
    ).toBe("2026-01-15T14:00:00.000Z");
    expect(
      zonedLocalToDate("2026-07-15T09:00", "America/New_York").toISOString(),
    ).toBe("2026-07-15T13:00:00.000Z");
  });

  it("shifts a time that falls in the spring-forward gap forward by the gap", () => {
    // 2026-03-08 02:00 EST jumps to 03:00 EDT: 02:30 does not exist.
    const instant = zonedLocalToDate("2026-03-08T02:30", "America/New_York");
    expect(instant.toISOString()).toBe("2026-03-08T07:30:00.000Z");
    expect(formatDateTimeInZone(instant, "America/New_York")).toBe(
      "2026-03-08T03:30:00",
    );
  });

  it("accepts the first valid time after the spring-forward gap", () => {
    const instant = zonedLocalToDate("2026-03-08T03:30", "America/New_York");
    expect(instant.toISOString()).toBe("2026-03-08T07:30:00.000Z");
  });

  it("picks the earlier instant for an ambiguous fall-back time", () => {
    // 2026-11-01 01:30 happens at 05:30Z (EDT) and 06:30Z (EST).
    const instant = zonedLocalToDate("2026-11-01T01:30", "America/New_York");
    expect(instant.toISOString()).toBe("2026-11-01T05:30:00.000Z");
    expect(formatDateTimeInZone(instant, "America/New_York")).toBe(
      "2026-11-01T01:30:00",
    );
  });

  it("accepts seconds and an explicit offset", () => {
    expect(
      zonedLocalToDate("2026-12-15T14:00:30", "Asia/Kolkata").toISOString(),
    ).toBe("2026-12-15T08:30:30.000Z");
    expect(
      zonedLocalToDate("2026-12-15T14:00:00+01:00", "Europe/London").toISOString(),
    ).toBe("2026-12-15T13:00:00.000Z");
  });

  it("rejects impossible calendar dates and unknown zones", () => {
    expect(() =>
      zonedLocalToDate("2026-02-30T10:00", "Europe/London"),
    ).toThrow(RangeError);
    expect(() =>
      zonedLocalToDate("2026-12-15T25:00", "Europe/London"),
    ).toThrow(RangeError);
    expect(() =>
      zonedLocalToDate("tomorrow at 3pm", "Europe/London"),
    ).toThrow(RangeError);
    expect(() =>
      zonedLocalToDate("2026-12-15T14:00", "Mars/Olympus_Mons"),
    ).toThrow(RangeError);
  });
});

describe("formatDateTimeInZone", () => {
  it("formats wall-clock time without an offset", () => {
    expect(
      formatDateTimeInZone(
        new Date("2026-01-15T14:00:00Z"),
        "America/New_York",
      ),
    ).toBe("2026-01-15T09:00:00");
    expect(
      formatDateTimeInZone(
        new Date("2026-07-15T14:00:00Z"),
        "America/New_York",
      ),
    ).toBe("2026-07-15T10:00:00");
  });

  it("pads every field", () => {
    expect(
      formatDateTimeInZone(new Date("2026-01-05T04:05:06Z"), "Asia/Kolkata"),
    ).toBe("2026-01-05T09:35:06");
  });
});
