/**
 * `schedule` integration: start workflows on a clock.
 *
 * Three user-friendly triggers all compile to a 5-field cron expression, which
 * the worker's `schedule-tick` job evaluates every minute in the trigger's time
 * zone. `timeZone` defaults to UTC — the compiler catalog shows it, so users
 * who want local time can ask for it explicitly.
 *
 * There is no `sample()`: a schedule cannot be dry-run against past data.
 */
import { z } from "zod";

import type {
  FieldSpec,
  Integration,
  JsonObject,
  TriggerDef,
  TriggerEvent,
} from "@/lib/workflow/types";

import {
  dayOfWeekName,
  formatLocalTime,
  parseCron,
  isValidTimeZone,
  zonedParts,
} from "./cron";

export const SCHEDULE_TRIGGER_TYPES = [
  "schedule.cron",
  "schedule.daily",
  "schedule.weekly",
] as const;

export type ScheduleTriggerType = (typeof SCHEDULE_TRIGGER_TYPES)[number];

export const WEEKDAY_NAMES = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type WeekdayName = (typeof WEEKDAY_NAMES)[number];

const WEEKDAY_TO_CRON: Record<WeekdayName, number> = {
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
  sun: 0,
};

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

const timeZoneSchema = z
  .string()
  .min(1)
  .max(64)
  .refine(isValidTimeZone, { message: "timeZone must be an IANA time zone" })
  .default("UTC")
  .describe("IANA time zone, e.g. Asia/Kolkata. Defaults to UTC.");

const timeSchema = z
  .string()
  .regex(TIME_PATTERN, "time must be a 24-hour HH:MM value")
  .describe("Local time in 24-hour HH:MM form, e.g. 09:30");

export const cronScheduleConfigSchema = z
  .object({
    cron: z
      .string()
      .min(1)
      .max(120)
      .describe(
        "Standard 5-field cron: minute hour day-of-month month day-of-week. Supports ranges, steps, lists and names (mon-fri, jan).",
      ),
    timeZone: timeZoneSchema,
  })
  .superRefine((config, ctx) => {
    try {
      parseCron(config.cron);
    } catch (error) {
      ctx.addIssue({
        code: "custom",
        path: ["cron"],
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });

export const dailyScheduleConfigSchema = z.object({
  time: timeSchema,
  timeZone: timeZoneSchema,
  weekdaysOnly: z
    .boolean()
    .default(false)
    .describe("When true, fire only Monday to Friday."),
});

export const weeklyScheduleConfigSchema = z.object({
  day: z
    .enum(WEEKDAY_NAMES)
    .describe("Weekday to fire on: mon, tue, wed, thu, fri, sat or sun."),
  time: timeSchema,
  timeZone: timeZoneSchema,
});

export type CronScheduleConfig = z.infer<typeof cronScheduleConfigSchema>;
export type DailyScheduleConfig = z.infer<typeof dailyScheduleConfigSchema>;
export type WeeklyScheduleConfig = z.infer<typeof weeklyScheduleConfigSchema>;

function splitTime(time: string): { hour: number; minute: number } {
  const match = TIME_PATTERN.exec(time);
  if (!match) throw new Error(`Invalid time "${time}" (expected HH:MM)`);
  const [hour, minute] = time.split(":").map(Number) as [number, number];
  return { hour, minute };
}

/**
 * The cron expression and time zone a stored trigger config fires on.
 * Throws `ZodError` for an invalid config.
 */
export function scheduleSpecFor(
  triggerType: string,
  config: unknown,
): { cron: string; timeZone: string } {
  switch (triggerType) {
    case "schedule.cron": {
      const parsed = cronScheduleConfigSchema.parse(config);
      return { cron: parsed.cron.trim(), timeZone: parsed.timeZone };
    }
    case "schedule.daily": {
      const parsed = dailyScheduleConfigSchema.parse(config);
      const { hour, minute } = splitTime(parsed.time);
      const days = parsed.weekdaysOnly ? "1-5" : "*";
      return { cron: `${minute} ${hour} * * ${days}`, timeZone: parsed.timeZone };
    }
    case "schedule.weekly": {
      const parsed = weeklyScheduleConfigSchema.parse(config);
      const { hour, minute } = splitTime(parsed.time);
      return {
        cron: `${minute} ${hour} * * ${WEEKDAY_TO_CRON[parsed.day]}`,
        timeZone: parsed.timeZone,
      };
    }
    default:
      throw new Error(`"${triggerType}" is not a schedule trigger`);
  }
}

// ---------------------------------------------------------------------------
// Trigger outputs
// ---------------------------------------------------------------------------

export const SCHEDULE_OUTPUT_FIELDS: FieldSpec[] = [
  {
    name: "firedAt",
    type: "datetime",
    description: "ISO timestamp of the minute the schedule fired.",
  },
  {
    name: "localTime",
    type: "string",
    description: 'Time in the schedule\'s time zone, e.g. "09:30".',
  },
  {
    name: "dayOfWeek",
    type: "string",
    description: 'Weekday in the schedule\'s time zone, e.g. "Monday".',
  },
];

export type ScheduleOutput = {
  firedAt: string;
  localTime: string;
  dayOfWeek: string;
};

/**
 * Build the event ref for a firing. The tick job calls this; `hydrate` reads it
 * back without touching the clock again.
 */
export function scheduleEventRef(
  firedAt: Date,
  timeZone: string,
): JsonObject & {
  firedAt: string;
  localTime: string;
  dayOfWeek: string;
  timeZone: string;
} {
  const parts = zonedParts(firedAt, timeZone);
  return {
    firedAt: firedAt.toISOString(),
    localTime: formatLocalTime(parts),
    dayOfWeek: dayOfWeekName(parts.dayOfWeek),
    timeZone,
  };
}

function stringField(ref: JsonObject, name: string): string | null {
  const value = ref[name];
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** Read the output from the event ref, recomputing only if it is incomplete. */
export function hydrateSchedule(event: TriggerEvent): ScheduleOutput {
  const firedAt =
    stringField(event.ref, "firedAt") ?? event.occurredAt ?? new Date().toISOString();

  const localTime = stringField(event.ref, "localTime");
  const dayOfWeek = stringField(event.ref, "dayOfWeek");
  if (localTime && dayOfWeek) return { firedAt, localTime, dayOfWeek };

  const timeZone = stringField(event.ref, "timeZone") ?? "UTC";
  const computed = scheduleEventRef(new Date(firedAt), timeZone);
  return {
    firedAt: computed.firedAt,
    localTime: computed.localTime,
    dayOfWeek: computed.dayOfWeek,
  };
}

function scheduleHydrate(event: TriggerEvent): Promise<ScheduleOutput> {
  return Promise.resolve(hydrateSchedule(event));
}

export const cronScheduleTrigger: TriggerDef<
  CronScheduleConfig,
  ScheduleOutput
> = {
  type: "schedule.cron",
  title: "On a cron schedule",
  description:
    "Starts the workflow when a standard 5-field cron expression matches the current minute in the configured time zone.",
  configSchema: cronScheduleConfigSchema,
  configFields: [
    {
      name: "cron",
      type: "string",
      description: "5-field cron: minute hour day-of-month month day-of-week.",
      required: true,
    },
    {
      name: "timeZone",
      type: "string",
      description: "IANA time zone, e.g. Asia/Kolkata. Defaults to UTC.",
    },
  ],
  outputFields: SCHEDULE_OUTPUT_FIELDS,
  examples: ["every weekday at 8am", "at 9:30 on the 1st of every month"],
  hydrate: scheduleHydrate,
};

export const dailyScheduleTrigger: TriggerDef<
  DailyScheduleConfig,
  ScheduleOutput
> = {
  type: "schedule.daily",
  title: "Every day at a time",
  description:
    "Starts the workflow every day (or every weekday) at the given local time.",
  configSchema: dailyScheduleConfigSchema,
  configFields: [
    {
      name: "time",
      type: "string",
      description: "24-hour HH:MM, e.g. 09:30.",
      required: true,
    },
    {
      name: "timeZone",
      type: "string",
      description: "IANA time zone, e.g. Asia/Kolkata. Defaults to UTC.",
    },
    {
      name: "weekdaysOnly",
      type: "boolean",
      description: "Fire Monday to Friday only.",
    },
  ],
  outputFields: SCHEDULE_OUTPUT_FIELDS,
  examples: ["every day at 8am", "every weekday at 9am"],
  hydrate: scheduleHydrate,
};

export const weeklyScheduleTrigger: TriggerDef<
  WeeklyScheduleConfig,
  ScheduleOutput
> = {
  type: "schedule.weekly",
  title: "Every week on a day",
  description:
    "Starts the workflow once a week on the given weekday and local time.",
  configSchema: weeklyScheduleConfigSchema,
  configFields: [
    {
      name: "day",
      type: "string",
      description: "Weekday: mon, tue, wed, thu, fri, sat or sun.",
      required: true,
      enum: [...WEEKDAY_NAMES],
    },
    { name: "time", type: "string", description: "24-hour HH:MM.", required: true },
    {
      name: "timeZone",
      type: "string",
      description: "IANA time zone, e.g. Asia/Kolkata. Defaults to UTC.",
    },
  ],
  outputFields: SCHEDULE_OUTPUT_FIELDS,
  examples: ["every Monday at 9am", "every Sunday at 7pm"],
  hydrate: scheduleHydrate,
};

export const scheduleTriggers: TriggerDef[] = [
  cronScheduleTrigger,
  dailyScheduleTrigger,
  weeklyScheduleTrigger,
];

export const scheduleIntegration: Integration = {
  id: "schedule",
  title: "Schedule",
  description:
    "Start automations on a clock: every day at a time, every week on a weekday, or a full cron expression.",
  connection: "none",
  triggers: scheduleTriggers,
  actions: [],
  limitations: [
    "Fires at most once per minute, and only while the mailpilot worker is running.",
    "The default time zone is UTC — set timeZone to your local zone for local times.",
    "There is no dry run for schedules: they only fire in the future.",
  ],
};
