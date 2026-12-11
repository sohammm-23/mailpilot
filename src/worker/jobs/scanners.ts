/**
 * Scheduled event scanners, run every 15 minutes in dev and production.
 *
 * pg-boss has no cross-restart key/value store, and `google_accounts` has no
 * scan watermark column, so calendar-change scans use the in-memory watermark
 * documented in `scan-state.ts`. Event ids are deterministic so a repeated
 * scan is safe: dispatch creates at most one run per `(automation, eventId)`.
 */
import type { calendar_v3 } from "googleapis";
import { and, eq, inArray } from "drizzle-orm";
import type { Job, PgBoss } from "pg-boss";

import { db, schema } from "../../lib/db";
import { PRIMARY_CALENDAR_ID } from "../../lib/google/calendar";
import { GoogleNotConnectedError } from "../../lib/google/oauth";
import {
  listChangedEvents,
  listUpcomingEvents,
} from "../../lib/integrations/calendar/triggers";
import {
  findThreadsAwaitingReply,
  type AwaitingReplyThread,
} from "../../lib/integrations/gmail/triggers";
import {
  createGoogleServices,
  type GoogleServices,
} from "../../lib/integrations/google-services";
import { JOBS } from "../../lib/queue";
import {
  getRegistry,
  parseStoredWorkflow,
} from "../../lib/workflow/app";
import type { WorkflowRegistry } from "../../lib/workflow/registry";
import type { TriggerEvent, Workflow } from "../../lib/workflow/types";

import {
  CALENDAR_SCAN_INTERVAL_MS,
  getLastCalendarScan,
  setLastCalendarScan,
} from "./scan-state";

const DAY_MS = 24 * 60 * 60 * 1000;
const STARTING_SOON_WINDOW_MS = DAY_MS;

export const SCAN_TRIGGER_TYPES = [
  "gmail.no_reply_after",
  "calendar.event_starting_soon",
  "calendar.event_created",
  "calendar.event_changed",
] as const;

export type ScanAutomation = {
  id: string;
  userId: string;
  triggerType: string;
  workflow: Workflow;
};

export type ScanLogger = {
  warn(message: string, context?: Record<string, unknown>): void;
};

export type ScanEventsDeps = {
  registry: WorkflowRegistry;
  loadAutomations(): Promise<ScanAutomation[]>;
  getServices(userId: string): Promise<GoogleServices>;
  enqueueEvent(event: TriggerEvent): Promise<void>;
  getLastScan(userId: string): Date | null;
  setLastScan(userId: string, at: Date): void;
  now?(): Date;
  findThreadsAwaitingReply?: typeof findThreadsAwaitingReply;
  listUpcomingEvents?: typeof listUpcomingEvents;
  listChangedEvents?: typeof listChangedEvents;
  logger?: ScanLogger;
};

export type ScanResult = {
  users: number;
  dispatched: number;
};

const defaultLogger: ScanLogger = {
  warn(message, context) {
    console.warn(`[scan-events] ${message}`, context ?? {});
  },
};

// ---------------------------------------------------------------------------
// Event builders (pure, deterministic ids)
// ---------------------------------------------------------------------------

/** One event per awaiting thread; the same thread fires once per `days` value. */
export function noReplyEvents(
  userId: string,
  days: number,
  threads: AwaitingReplyThread[],
): TriggerEvent[] {
  return threads.map((thread) => ({
    userId,
    triggerType: "gmail.no_reply_after",
    eventId: `${thread.threadId}:${days}`,
    ref: { gmailId: thread.gmailId },
    occurredAt: thread.sentAt,
  }));
}

function eventStartMillis(event: calendar_v3.Schema$Event): number | null {
  const raw = event.start?.dateTime ?? event.start?.date;
  if (!raw) return null;
  const parsed = raw.includes("T")
    ? Date.parse(raw)
    : Date.parse(`${raw}T00:00:00Z`);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Fire when `start - minutesBefore <= now` and the event has not started yet. */
export function startingSoonEvents(
  userId: string,
  minutesBefore: number,
  events: calendar_v3.Schema$Event[],
  now: Date,
): TriggerEvent[] {
  const result: TriggerEvent[] = [];

  for (const event of events) {
    if (!event.id) continue;
    const startMs = eventStartMillis(event);
    if (startMs === null) continue;

    const fireAt = startMs - minutesBefore * 60_000;
    if (fireAt > now.getTime()) continue;
    if (startMs < now.getTime()) continue;

    const startRaw = event.start?.dateTime ?? event.start?.date ?? "";
    result.push({
      userId,
      triggerType: "calendar.event_starting_soon",
      eventId: `${event.id}:${startRaw}:${minutesBefore}`,
      ref: { eventId: event.id, calendarId: PRIMARY_CALENDAR_ID },
      occurredAt: new Date(startMs).toISOString(),
    });
  }

  return result;
}

/**
 * Newly created events and edits/cancellations since `lastScan`. Created events
 * use `created`, changes use `updated` (which is also set for cancellations).
 */
export function calendarChangeEvents(
  userId: string,
  events: calendar_v3.Schema$Event[],
  lastScan: Date,
): TriggerEvent[] {
  const result: TriggerEvent[] = [];
  const lastMs = lastScan.getTime();

  for (const event of events) {
    if (!event.id) continue;
    const createdRaw = event.created ?? "";
    const updatedRaw = event.updated ?? "";
    const createdMs = Date.parse(createdRaw);
    const updatedMs = Date.parse(updatedRaw);

    if (
      event.status !== "cancelled" &&
      Number.isFinite(createdMs) &&
      createdMs >= lastMs
    ) {
      result.push({
        userId,
        triggerType: "calendar.event_created",
        eventId: `${event.id}:${createdRaw}`,
        ref: { eventId: event.id, calendarId: PRIMARY_CALENDAR_ID },
        occurredAt: createdRaw,
      });
      continue;
    }

    if (Number.isFinite(updatedMs) && updatedMs >= lastMs) {
      result.push({
        userId,
        triggerType: "calendar.event_changed",
        eventId: `${event.id}:${updatedRaw}`,
        ref: { eventId: event.id, calendarId: PRIMARY_CALENDAR_ID },
        occurredAt: updatedRaw,
      });
    }
  }

  return result;
}

// ---------------------------------------------------------------------------
// Default wiring
// ---------------------------------------------------------------------------

async function loadScanAutomations(): Promise<ScanAutomation[]> {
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
        inArray(schema.automations.trigger_type, [...SCAN_TRIGGER_TYPES]),
      ),
    );

  const automations: ScanAutomation[] = [];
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
      // A broken rule must not stop the scanner for everyone else.
    }
  }
  return automations;
}

export function createScanEventsDeps(
  boss: PgBoss,
  overrides: Partial<ScanEventsDeps> = {},
): ScanEventsDeps {
  return {
    registry: overrides.registry ?? getRegistry(),
    loadAutomations: overrides.loadAutomations ?? loadScanAutomations,
    getServices: overrides.getServices ?? createGoogleServices,
    enqueueEvent:
      overrides.enqueueEvent ??
      (async (event) => {
        await boss.send(JOBS.DISPATCH_EVENT, event, {
          singletonKey: `${event.userId}:${event.triggerType}:${event.eventId}`,
        });
      }),
    getLastScan: overrides.getLastScan ?? getLastCalendarScan,
    setLastScan: overrides.setLastScan ?? setLastCalendarScan,
    now: overrides.now,
    findThreadsAwaitingReply: overrides.findThreadsAwaitingReply,
    listUpcomingEvents: overrides.listUpcomingEvents,
    listChangedEvents: overrides.listChangedEvents,
    logger: overrides.logger,
  };
}

function configFor(
  automation: ScanAutomation,
  registry: WorkflowRegistry,
): unknown {
  try {
    const trigger = registry.getTrigger(automation.triggerType);
    const parsed = trigger.configSchema.safeParse(
      automation.workflow.trigger.config,
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Scan
// ---------------------------------------------------------------------------

export async function scanEvents(deps: ScanEventsDeps): Promise<ScanResult> {
  const logger = deps.logger ?? defaultLogger;
  const now = deps.now?.() ?? new Date();
  const findThreads =
    deps.findThreadsAwaitingReply ?? findThreadsAwaitingReply;
  const listUpcoming = deps.listUpcomingEvents ?? listUpcomingEvents;
  const listChanged = deps.listChangedEvents ?? listChangedEvents;

  const byUser = new Map<string, ScanAutomation[]>();
  for (const automation of await deps.loadAutomations()) {
    const list = byUser.get(automation.userId) ?? [];
    list.push(automation);
    byUser.set(automation.userId, list);
  }

  const seen = new Set<string>();
  let dispatched = 0;
  const enqueueOnce = async (event: TriggerEvent): Promise<void> => {
    const key = `${event.userId}:${event.triggerType}:${event.eventId}`;
    if (seen.has(key)) return;
    seen.add(key);
    await deps.enqueueEvent(event);
    dispatched += 1;
  };

  for (const [userId, automations] of byUser) {
    const noReply = automations.filter(
      (automation) => automation.triggerType === "gmail.no_reply_after",
    );
    const startingSoon = automations.filter(
      (automation) => automation.triggerType === "calendar.event_starting_soon",
    );
    const calendarChanges = automations.filter(
      (automation) =>
        automation.triggerType === "calendar.event_created" ||
        automation.triggerType === "calendar.event_changed",
    );

    let servicesPromise: Promise<GoogleServices> | null = null;
    const services = (): Promise<GoogleServices> => {
      servicesPromise ??= deps.getServices(userId);
      return servicesPromise;
    };

    try {
      if (noReply.length > 0) {
        const { gmail } = await services();

        const daysSet = new Set<number>();
        for (const automation of noReply) {
          const config = configFor(automation, deps.registry) as
            | { days?: unknown }
            | null;
          if (typeof config?.days === "number" && config.days >= 1) {
            daysSet.add(Math.trunc(config.days));
          }
        }

        for (const days of daysSet) {
          const threads = await findThreads(gmail, days, now);
          for (const event of noReplyEvents(userId, days, threads)) {
            await enqueueOnce(event);
          }
        }
      }

      if (startingSoon.length > 0) {
        const { calendar } = await services();
        const events = await listUpcoming(
          calendar,
          now,
          new Date(now.getTime() + STARTING_SOON_WINDOW_MS),
        );

        const minutesSet = new Set<number>();
        for (const automation of startingSoon) {
          const config = configFor(automation, deps.registry) as
            | { minutesBefore?: unknown }
            | null;
          if (
            typeof config?.minutesBefore === "number" &&
            config.minutesBefore >= 1
          ) {
            minutesSet.add(Math.trunc(config.minutesBefore));
          }
        }

        for (const minutesBefore of minutesSet) {
          for (const event of startingSoonEvents(
            userId,
            minutesBefore,
            events,
            now,
          )) {
            await enqueueOnce(event);
          }
        }
      }

      if (calendarChanges.length > 0) {
        const { calendar } = await services();
        const lastScan =
          deps.getLastScan(userId) ??
          new Date(now.getTime() - CALENDAR_SCAN_INTERVAL_MS);
        const events = await listChanged(calendar, lastScan);

        const wanted = new Set(
          calendarChanges.map((automation) => automation.triggerType),
        );
        for (const event of calendarChangeEvents(userId, events, lastScan)) {
          if (!wanted.has(event.triggerType)) continue;
          await enqueueOnce(event);
        }
        deps.setLastScan(userId, now);
      }
    } catch (error) {
      if (error instanceof GoogleNotConnectedError) {
        logger.warn("Google account is not connected; skipping user", {
          userId,
        });
        continue;
      }
      throw error;
    }
  }

  return { users: byUser.size, dispatched };
}

export async function runScanEventsJob(
  _job: Job<unknown>,
  deps: ScanEventsDeps,
): Promise<void> {
  const result = await scanEvents(deps);
  if (result.dispatched > 0) {
    console.log(
      `[scan-events] users=${result.users} dispatched=${result.dispatched}`,
    );
  }
}

export async function registerScannerJob(boss: PgBoss): Promise<void> {
  const deps = createScanEventsDeps(boss);
  await boss.work<unknown>(JOBS.SCAN_EVENTS, async (jobs: Job<unknown>[]) => {
    for (const job of jobs) {
      await runScanEventsJob(job, deps);
    }
  });

  // Dev and production both scan; unlike the Gmail poller this does not rely
  // on Pub/Sub push.
  await boss.schedule(JOBS.SCAN_EVENTS, "*/15 * * * *", null, {
    key: JOBS.SCAN_EVENTS,
    singletonKey: JOBS.SCAN_EVENTS,
  });
  console.log(
    `[worker] registered ${JOBS.SCAN_EVENTS}; scheduled every 15 minutes`,
  );
}
