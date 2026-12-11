/**
 * Date inputs for the Calendar integration are deliberately forgiving:
 *
 *   - `YYYY-MM-DD`                all-day date (start of day in the user's zone)
 *   - `YYYY-MM-DDTHH:mm[:ss]`     local wall time, interpreted in the user's zone
 *   - `...Z` / `...+05:30`        an explicit instant (offset wins)
 *
 * Wall-clock conversion goes through `src/lib/extract/timezone.ts`, which
 * resolves DST correctly (ambiguous times pick the earlier instant, skipped
 * times shift forward).
 */
import { zonedLocalToDate, zonedParts } from "@/lib/extract/timezone";

const DAY_MS = 24 * 60 * 60 * 1000;

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const LOCAL_DATE_TIME =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/;
const EXPLICIT_INSTANT =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/;

export type ParsedDateInput = {
  /** True for `YYYY-MM-DD` input (Google all-day event). */
  allDay: boolean;
  /** Calendar date in the user's zone, `YYYY-MM-DD`. */
  date: string;
  /** The instant corresponding to the start of the value. */
  instant: Date;
  /** The original trimmed input. */
  input: string;
};

/** `YYYY-MM-DD` that exists in the calendar (rejects 2026-02-30). */
export function isValidDateOnly(value: string): boolean {
  const match = DATE_ONLY.exec(value.trim());
  if (!match) return false;
  const [, year, month, day] = match;
  const date = new Date(
    Date.UTC(Number(year), Number(month) - 1, Number(day)),
  );
  return (
    date.getUTCFullYear() === Number(year) &&
    date.getUTCMonth() === Number(month) - 1 &&
    date.getUTCDate() === Number(day)
  );
}

/** `instant` rendered as `YYYY-MM-DD` in `timeZone`. */
export function formatDateInZone(instant: Date, timeZone: string): string {
  const parts = zonedParts(instant, timeZone);
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${String(parts.year).padStart(4, "0")}-${pad(parts.month)}-${pad(
    parts.day,
  )}`;
}

/** Add whole days to a `YYYY-MM-DD` date (calendar arithmetic, UTC-based). */
export function addDaysToDate(date: string, days: number): string {
  if (!isValidDateOnly(date)) {
    throw new RangeError(`Invalid date "${date}"`);
  }
  const parsed = new Date(`${date.trim()}T00:00:00Z`);
  const shifted = new Date(parsed.getTime() + days * DAY_MS);
  return shifted.toISOString().slice(0, 10);
}

/** Whole-day difference `b - a` for two `YYYY-MM-DD` dates. */
export function daysBetweenDates(a: string, b: string): number {
  if (!isValidDateOnly(a) || !isValidDateOnly(b)) {
    throw new RangeError(`Invalid date range "${a}" to "${b}"`);
  }
  const start = new Date(`${a.trim()}T00:00:00Z`).getTime();
  const end = new Date(`${b.trim()}T00:00:00Z`).getTime();
  return Math.round((end - start) / DAY_MS);
}

/**
 * Parse one date input. Throws `RangeError` for malformed/impossible values.
 *
 * A date-only value is all-day and resolves to midnight in `timeZone`; a local
 * date-time resolves through the zone's offset at that date; an explicit
 * offset is used as-is and the zoned date is derived from it.
 */
export function parseDateInput(
  value: string,
  timeZone: string,
): ParsedDateInput {
  const trimmed = value.trim();
  if (!trimmed) throw new RangeError("Date input must not be empty");

  if (DATE_ONLY.test(trimmed)) {
    if (!isValidDateOnly(trimmed)) {
      throw new RangeError(`Invalid date "${value}"`);
    }
    return {
      allDay: true,
      date: trimmed,
      instant: zonedLocalToDate(`${trimmed}T00:00`, timeZone),
      input: trimmed,
    };
  }

  if (LOCAL_DATE_TIME.test(trimmed)) {
    const instant = zonedLocalToDate(trimmed, timeZone);
    return {
      allDay: false,
      date: formatDateInZone(instant, timeZone),
      instant,
      input: trimmed,
    };
  }

  if (EXPLICIT_INSTANT.test(trimmed)) {
    const instant = new Date(trimmed.replace(" ", "T"));
    if (Number.isNaN(instant.getTime())) {
      throw new RangeError(`Invalid date-time "${value}"`);
    }
    return {
      allDay: false,
      date: formatDateInZone(instant, timeZone),
      instant,
      input: trimmed,
    };
  }

  throw new RangeError(
    `Expected "YYYY-MM-DD", "YYYY-MM-DDTHH:mm" or an ISO date-time with offset, got "${value}"`,
  );
}
