/**
 * Converting an email's "local" date-time ("2026-12-15T14:00") into a real
 * instant needs the IANA time zone's UTC offset *at that date* — offsets change
 * with daylight saving. The runtime has no Temporal API yet, so we derive the
 * offset from `Intl.DateTimeFormat` and resolve it in two passes.
 *
 * Disambiguation rules (matching Temporal's "compatible" behaviour):
 * - Normal times map to exactly one instant.
 * - Ambiguous times (clocks fall back, the wall time happens twice) resolve to
 *   the *earlier* instant.
 * - Skipped times (clocks spring forward, the wall time does not exist) shift
 *   *forward* by the length of the gap. For example, 2026-03-08T02:30 in
 *   America/New_York becomes 2026-03-08T07:30Z, i.e. 03:30 EDT.
 */

export type ZonedParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

const WALL_DATE_TIME =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/;
const EXPLICIT_INSTANT =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/;

const DAY_MS = 24 * 60 * 60 * 1000;

/** True when `timeZone` is an IANA zone the runtime understands. */
export function isValidTimeZone(timeZone: string): boolean {
  if (!timeZone.trim()) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** The wall-clock fields of `instant` as seen in `timeZone`. */
export function zonedParts(instant: Date, timeZone: string): ZonedParts {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts = formatter.formatToParts(instant);
  const field = (type: Intl.DateTimeFormatPartTypes): number => {
    const part = parts.find((candidate) => candidate.type === type);
    return part ? Number(part.value) : Number.NaN;
  };
  return {
    year: field("year"),
    month: field("month"),
    day: field("day"),
    hour: field("hour"),
    minute: field("minute"),
    second: field("second"),
  };
}

/** UTC offset of `timeZone` at `instant`, in milliseconds (east is positive). */
export function zoneOffsetMs(instant: Date, timeZone: string): number {
  const parts = zonedParts(instant, timeZone);
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  const wholeSecond = instant.getTime() - instant.getMilliseconds();
  return asUtc - wholeSecond;
}

function parseWallDateTime(local: string): ZonedParts {
  const match = WALL_DATE_TIME.exec(local.trim());
  if (!match) {
    throw new RangeError(
      `Expected an ISO 8601 local date-time like "2026-12-15T14:00", got "${local}"`,
    );
  }
  const [, year, month, day, hour, minute, second] = match;
  const parts: ZonedParts = {
    year: Number(year),
    month: Number(month),
    day: Number(day),
    hour: Number(hour),
    minute: Number(minute),
    second: second ? Number(second) : 0,
  };
  if (
    parts.month < 1 ||
    parts.month > 12 ||
    parts.day < 1 ||
    parts.day > 31 ||
    parts.hour > 23 ||
    parts.minute > 59 ||
    parts.second > 59
  ) {
    throw new RangeError(`Invalid local date-time "${local}"`);
  }
  // Date.UTC silently rolls 2026-02-30 over to March; reject that.
  const check = new Date(
    Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
    ),
  );
  if (
    check.getUTCFullYear() !== parts.year ||
    check.getUTCMonth() !== parts.month - 1 ||
    check.getUTCDate() !== parts.day ||
    check.getUTCHours() !== parts.hour ||
    check.getUTCMinutes() !== parts.minute ||
    check.getUTCSeconds() !== parts.second
  ) {
    throw new RangeError(`Invalid local date-time "${local}"`);
  }
  return parts;
}

/**
 * Convert a wall-clock date-time in `timeZone` to the matching `Date`.
 * Accepts an explicit offset or `Z` suffix too (then the value is already an
 * instant and `timeZone` is ignored); this keeps a chatty model's output usable.
 * Throws `RangeError` for malformed or impossible dates and unknown time zones.
 */
export function zonedLocalToDate(local: string, timeZone: string): Date {
  const trimmed = local.trim();
  if (EXPLICIT_INSTANT.test(trimmed)) {
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) {
      throw new RangeError(`Invalid date-time "${local}"`);
    }
    return parsed;
  }
  if (!isValidTimeZone(timeZone)) {
    throw new RangeError(`Unknown time zone "${timeZone}"`);
  }

  const parts = parseWallDateTime(trimmed);
  const wallMs = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );

  // Sample the offset a day either side of the wall time so both sides of a
  // DST transition are represented.
  const offsetBefore = zoneOffsetMs(new Date(wallMs - DAY_MS), timeZone);
  const offsetAfter = zoneOffsetMs(new Date(wallMs + DAY_MS), timeZone);

  const offsets = offsetBefore === offsetAfter
    ? [offsetBefore]
    : [offsetBefore, offsetAfter];

  const valid = offsets
    .map((offset) => ({
      offset,
      instant: new Date(wallMs - offset),
    }))
    .filter(({ offset, instant }) => zoneOffsetMs(instant, timeZone) === offset)
    .sort((a, b) => a.instant.getTime() - b.instant.getTime());

  if (valid.length > 0) {
    // Ambiguous times: prefer the earlier instant.
    return valid[0].instant;
  }

  // Skipped time: apply the pre-transition offset, which moves the result
  // forward by the gap (e.g. 02:30 EST -> 03:30 EDT).
  return new Date(wallMs - offsetBefore);
}

/**
 * Format `instant` as wall-clock `YYYY-MM-DDTHH:mm:ss` in `timeZone` — no
 * offset, exactly what Google Calendar's `dateTime` + `timeZone` pair expects.
 */
export function formatDateTimeInZone(
  instant: Date,
  timeZone: string,
): string {
  const parts = zonedParts(instant, timeZone);
  const pad = (value: number, size = 2): string =>
    String(value).padStart(size, "0");
  return `${pad(parts.year, 4)}-${pad(parts.month)}-${pad(parts.day)}T${pad(
    parts.hour,
  )}:${pad(parts.minute)}:${pad(parts.second)}`;
}
