/**
 * A small, dependency-free 5-field cron matcher.
 *
 * Supported syntax per field:
 *   - `*` (every value) and `*` plus `/n` (every n-th value)
 *   - single numbers (`5`), ranges (`1-5`), lists (`1,3,5-9`)
 *   - steps on ranges (`1-31/2`) and single values (`5/10` = 5,15,25,…)
 *   - month names (`jan`…`dec`) and weekday names (`sun`…`sat`)
 *
 * Ranges: minute 0-59, hour 0-23, day of month 1-31, month 1-12, day of week
 * 0-7 (both 0 and 7 are Sunday). Day-of-month and day-of-week follow classic
 * Vixie cron semantics: when both are restricted, a day matches if EITHER
 * matches; otherwise both must match.
 *
 * Matching happens in an IANA time zone (`Intl.DateTimeFormat`), so DST is
 * handled by the platform rather than by offset arithmetic here.
 */
export class InvalidCronError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidCronError";
  }
}

export type CronFields = {
  minutes: Set<number>;
  hours: Set<number>;
  daysOfMonth: Set<number>;
  months: Set<number>;
  daysOfWeek: Set<number>;
};

export type ParsedCron = CronFields & {
  expression: string;
  dayOfMonthRestricted: boolean;
  dayOfWeekRestricted: boolean;
};

export type CronMatchState = {
  minute: number;
  hour: number;
  dayOfMonth: number;
  month: number;
  /** 0 = Sunday … 6 = Saturday. */
  dayOfWeek: number;
};

const MONTH_NAMES: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

const DAY_NAMES: Record<string, number> = {
  sun: 0,
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
};

const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

type FieldSpec = {
  name: string;
  min: number;
  max: number;
  names?: Record<string, number>;
};

const FIELD_SPECS: [FieldSpec, FieldSpec, FieldSpec, FieldSpec, FieldSpec] = [
  { name: "minute", min: 0, max: 59 },
  { name: "hour", min: 0, max: 23 },
  { name: "day of month", min: 1, max: 31 },
  { name: "month", min: 1, max: 12, names: MONTH_NAMES },
  { name: "day of week", min: 0, max: 7, names: DAY_NAMES },
];

function parseValue(token: string, spec: FieldSpec): number {
  const trimmed = token.trim();
  if (trimmed === "") {
    throw new InvalidCronError(`Empty value in the ${spec.name} field`);
  }
  if (spec.names) {
    const named = spec.names[trimmed.toLowerCase()];
    if (named !== undefined) return named;
  }
  if (!/^\d+$/.test(trimmed)) {
    throw new InvalidCronError(
      `"${trimmed}" is not a valid ${spec.name} value`,
    );
  }
  return Number(trimmed);
}

function parseField(source: string, spec: FieldSpec): Set<number> {
  const values = new Set<number>();

  for (const element of source.split(",")) {
    if (element === "") {
      throw new InvalidCronError(`Empty list item in the ${spec.name} field`);
    }

    const parts = element.split("/");
    if (parts.length > 2) {
      throw new InvalidCronError(`"${element}" has too many "/" in the ${spec.name} field`);
    }
    const [rangePart, stepPart] = parts;

    let step = 1;
    if (stepPart !== undefined) {
      if (!/^\d+$/.test(stepPart) || Number(stepPart) < 1) {
        throw new InvalidCronError(
          `"${stepPart}" is not a valid step in the ${spec.name} field`,
        );
      }
      step = Number(stepPart);
    }

    let start: number;
    let end: number;

    if (rangePart === "*") {
      start = spec.min;
      end = spec.max;
    } else if (rangePart.includes("-")) {
      const [fromToken, toToken, ...rest] = rangePart.split("-");
      if (rest.length > 0 || fromToken === "" || toToken === undefined) {
        throw new InvalidCronError(
          `"${rangePart}" is not a valid range in the ${spec.name} field`,
        );
      }
      start = parseValue(fromToken, spec);
      end = parseValue(toToken, spec);
    } else {
      start = parseValue(rangePart, spec);
      // `5/10` means "from 5 to the maximum, every 10".
      end = stepPart !== undefined ? spec.max : start;
    }

    if (start < spec.min || end > spec.max) {
      throw new InvalidCronError(
        `The ${spec.name} field must be between ${spec.min} and ${spec.max}`,
      );
    }
    if (start > end) {
      throw new InvalidCronError(
        `The ${spec.name} range "${rangePart}" starts after it ends`,
      );
    }

    for (let value = start; value <= end; value += step) {
      values.add(value);
    }
  }

  return values;
}

const SUNDAY_ALIAS = 7;

/** Parse a 5-field cron expression. Throws `InvalidCronError` with a clear message. */
export function parseCron(expression: string): ParsedCron {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) {
    throw new InvalidCronError(
      `Cron expressions need 5 fields (minute hour day-of-month month day-of-week); got ${fields.length}`,
    );
  }

  const [minuteSource, hourSource, domSource, monthSource, dowSource] = fields;
  const minutes = parseField(minuteSource, FIELD_SPECS[0]);
  const hours = parseField(hourSource, FIELD_SPECS[1]);
  const daysOfMonth = parseField(domSource, FIELD_SPECS[2]);
  const months = parseField(monthSource, FIELD_SPECS[3]);
  const daysOfWeek = parseField(dowSource, FIELD_SPECS[4]);

  // Normalise 7 → 0 so matching only deals with 0-6.
  if (daysOfWeek.has(SUNDAY_ALIAS)) {
    daysOfWeek.delete(SUNDAY_ALIAS);
    daysOfWeek.add(0);
  }

  return {
    minutes,
    hours,
    daysOfMonth,
    months,
    daysOfWeek,
    expression,
    dayOfMonthRestricted: domSource !== "*" && domSource !== "*/1",
    dayOfWeekRestricted: dowSource !== "*" && dowSource !== "*/1",
  };
}

/** Match already-parsed cron fields against a local-time state. */
export function matchesCron(parsed: ParsedCron, state: CronMatchState): boolean {
  if (!parsed.minutes.has(state.minute)) return false;
  if (!parsed.hours.has(state.hour)) return false;
  if (!parsed.months.has(state.month)) return false;

  const domMatches = parsed.daysOfMonth.has(state.dayOfMonth);
  const dowMatches = parsed.daysOfWeek.has(state.dayOfWeek);

  if (parsed.dayOfMonthRestricted && parsed.dayOfWeekRestricted) {
    return domMatches || dowMatches;
  }
  return domMatches && dowMatches;
}

export type ZonedParts = CronMatchState & {
  year: number;
  /** 0 = Sunday … 6 = Saturday. */
  dayOfWeek: number;
};

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

/** Break a UTC instant into calendar parts in `timeZone`. */
export function zonedParts(date: Date, timeZone: string): ZonedParts {
  if (!isValidTimeZone(timeZone)) {
    throw new Error(`"${timeZone}" is not a valid IANA time zone`);
  }

  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
  });

  const parts: Record<string, string> = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== "literal") parts[part.type] = part.value;
  }

  const dayOfWeek = WEEKDAY_INDEX[parts.weekday ?? "Sun"];
  if (dayOfWeek === undefined) {
    throw new Error(`Could not read the weekday in "${timeZone}"`);
  }

  return {
    year: Number(parts.year),
    month: Number(parts.month),
    dayOfMonth: Number(parts.day),
    // Some ICU versions report midnight as "24" with hour12: false.
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    dayOfWeek,
  };
}

/** Convenience: does `expression` match this instant in `timeZone`? */
export function cronMatchesAt(
  expression: string,
  date: Date,
  timeZone: string,
): boolean {
  return matchesCron(parseCron(expression), zonedParts(date, timeZone));
}

/** "Monday" from a 0-6 index. */
export function dayOfWeekName(dayOfWeek: number): string {
  return WEEKDAY_NAMES[((dayOfWeek % 7) + 7) % 7];
}

/** "HH:MM" for the given parts. */
export function formatLocalTime(parts: Pick<ZonedParts, "hour" | "minute">): string {
  return `${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`;
}
