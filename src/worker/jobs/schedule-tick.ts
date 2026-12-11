/**
 * `schedule-tick`: every minute, fire the schedule automations whose cron
 * expression matches the current minute in their own time zone.
 *
 * Firing means enqueueing a `dispatch-event` job with an event id of
 * `${automationId}:${minuteISO}`. The watermark in `scan_state` plus the
 * `(automation, event)` uniqueness of `workflow_runs` keep overlapping ticks
 * from running a schedule twice in the same minute.
 *
 * Cron expressions are parsed here rather than inside the integration so one
 * broken automation never stops the tick for everyone else.
 */
import { and, eq, inArray } from "drizzle-orm";
import type { Job, PgBoss } from "pg-boss";

import { db, schema } from "../../lib/db";
import {
  scheduleEventRef,
  scheduleSpecFor,
  SCHEDULE_TRIGGER_TYPES,
} from "../../lib/integrations/schedule";
import {
  matchesCron,
  parseCron,
  zonedParts,
} from "../../lib/integrations/schedule/cron";
import { JOBS } from "../../lib/queue";
import { parseStoredWorkflow } from "../../lib/workflow/app";
import type { TriggerEvent, Workflow } from "../../lib/workflow/types";

export const SCHEDULE_TICK_JOB = "schedule-tick";

export const SCHEDULE_TICK_CRON = "* * * * *";

export type ScheduleAutomation = {
  id: string;
  userId: string;
  triggerType: string;
  workflow: Workflow;
};

export type ScheduleTickLogger = {
  warn(message: string, context?: Record<string, unknown>): void;
};

export type ScheduleTickDeps = {
  loadAutomations(): Promise<ScheduleAutomation[]>;
  /** Last fired minute key (`minuteKey` format) for this automation. */
  getLastFired(automation: ScheduleAutomation): Promise<string | null>;
  markFired(automation: ScheduleAutomation, minute: string): Promise<void>;
  enqueueEvent(event: TriggerEvent): Promise<void>;
  now?(): Date;
  logger?: ScheduleTickLogger;
};

export type ScheduleTickResult = {
  checked: number;
  fired: number;
};

const defaultLogger: ScheduleTickLogger = {
  warn(message, context) {
    console.warn(`[schedule-tick] ${message}`, context ?? {});
  },
};

/** ISO timestamp for the start of the minute containing `date`. */
export function minuteKey(date: Date): string {
  const floored = Math.floor(date.getTime() / 60_000) * 60_000;
  return new Date(floored).toISOString();
}

function scanStateKey(automationId: string): string {
  return `schedule:${automationId}`;
}

// ---------------------------------------------------------------------------
// Default wiring
// ---------------------------------------------------------------------------

async function loadScheduleAutomations(): Promise<ScheduleAutomation[]> {
  const rows = await db
    .select({
      id: schema.automations.id,
      userId: schema.automations.user_id,
      triggerType: schema.automations.trigger_type,
      compiledRule: schema.automations.compiled_rule,
    })
    .from(schema.automations)
    .where(
      and(
        eq(schema.automations.enabled, true),
        inArray(schema.automations.trigger_type, [...SCHEDULE_TRIGGER_TYPES]),
      ),
    );

  const automations: ScheduleAutomation[] = [];
  for (const row of rows) {
    if (!row.triggerType) continue;
    try {
      const workflow = parseStoredWorkflow(row.compiledRule);
      if (workflow.trigger.type !== row.triggerType) continue;
      automations.push({
        id: row.id,
        userId: row.userId,
        triggerType: row.triggerType,
        workflow,
      });
    } catch {
      // A broken rule must not stop the tick for everyone else.
    }
  }
  return automations;
}

async function getLastFired(automation: ScheduleAutomation): Promise<string | null> {
  const rows = await db
    .select({ value: schema.scanState.value })
    .from(schema.scanState)
    .where(
      and(
        eq(schema.scanState.user_id, automation.userId),
        eq(schema.scanState.key, scanStateKey(automation.id)),
      ),
    )
    .limit(1);

  const value = rows[0]?.value;
  return typeof value?.lastFired === "string" ? value.lastFired : null;
}

async function markFired(
  automation: ScheduleAutomation,
  minute: string,
): Promise<void> {
  await db
    .insert(schema.scanState)
    .values({
      user_id: automation.userId,
      key: scanStateKey(automation.id),
      value: { lastFired: minute },
    })
    .onConflictDoUpdate({
      target: [schema.scanState.user_id, schema.scanState.key],
      set: { value: { lastFired: minute } },
    });
}

export function createScheduleTickDeps(
  boss: PgBoss,
  overrides: Partial<ScheduleTickDeps> = {},
): ScheduleTickDeps {
  return {
    loadAutomations: overrides.loadAutomations ?? loadScheduleAutomations,
    getLastFired: overrides.getLastFired ?? getLastFired,
    markFired: overrides.markFired ?? markFired,
    enqueueEvent:
      overrides.enqueueEvent ??
      (async (event) => {
        await boss.send(JOBS.DISPATCH_EVENT, event, {
          singletonKey: `${event.userId}:${event.triggerType}:${event.eventId}`,
        });
      }),
    now: overrides.now,
    logger: overrides.logger,
  };
}

// ---------------------------------------------------------------------------
// Tick
// ---------------------------------------------------------------------------

export async function tickSchedules(
  deps: ScheduleTickDeps,
): Promise<ScheduleTickResult> {
  const logger = deps.logger ?? defaultLogger;
  const now = deps.now?.() ?? new Date();
  const minute = minuteKey(now);

  let fired = 0;
  const automations = await deps.loadAutomations();

  for (const automation of automations) {
    let spec: { cron: string; timeZone: string };
    try {
      spec = scheduleSpecFor(
        automation.triggerType,
        automation.workflow.trigger.config,
      );
      const parsed = parseCron(spec.cron);
      const parts = zonedParts(now, spec.timeZone);
      if (!matchesCron(parsed, parts)) continue;
    } catch (error) {
      logger.warn("skipping a schedule with an invalid config", {
        automationId: automation.id,
        error: error instanceof Error ? error.message : String(error),
      });
      continue;
    }

    const lastFired = await deps.getLastFired(automation);
    if (lastFired === minute) continue;

    const event: TriggerEvent = {
      userId: automation.userId,
      triggerType: automation.triggerType,
      eventId: `${automation.id}:${minute}`,
      ref: scheduleEventRef(now, spec.timeZone),
      occurredAt: minute,
    };

    await deps.enqueueEvent(event);
    await deps.markFired(automation, minute);
    fired += 1;
  }

  return { checked: automations.length, fired };
}

export async function runScheduleTickJob(
  _job: Job<unknown>,
  deps: ScheduleTickDeps,
): Promise<void> {
  const result = await tickSchedules(deps);
  if (result.fired > 0) {
    console.log(
      `[schedule-tick] checked=${result.checked} fired=${result.fired}`,
    );
  }
}

export async function registerScheduleTickJob(boss: PgBoss): Promise<void> {
  const deps = createScheduleTickDeps(boss);
  await boss.work<unknown>(SCHEDULE_TICK_JOB, async (jobs: Job<unknown>[]) => {
    for (const job of jobs) {
      await runScheduleTickJob(job, deps);
    }
  });

  await boss.schedule(SCHEDULE_TICK_JOB, SCHEDULE_TICK_CRON, null, {
    key: SCHEDULE_TICK_JOB,
    singletonKey: SCHEDULE_TICK_JOB,
  });
  console.log(
    `[worker] registered ${SCHEDULE_TICK_JOB}; scheduled every minute`,
  );
}
