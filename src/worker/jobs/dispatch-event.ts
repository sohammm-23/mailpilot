/**
 * `dispatch-event`: turn one source event into zero or more `run-workflow`
 * jobs.
 *
 * Fan-out: the Gmail sync emits ONE `gmail.new_email` event per message.
 * Dispatch also considers automations whose trigger is
 * `gmail.new_email_matching_search` or `gmail.new_attachment` for that message,
 * so a single sync does not have to emit three events. Those two triggers need
 * the Gmail API to decide, and the check happens here; `gmail.new_email` config
 * filters (`from`, `subjectContains`, `label`, `hasAttachment`) are enforced at
 * run time by the injected trigger-precondition filter.
 */
import { and, eq, inArray, isNull, or } from "drizzle-orm";
import type { Job, PgBoss } from "pg-boss";
import { z } from "zod";

import { db, schema } from "../../lib/db";
import { GoogleNotConnectedError } from "../../lib/google/oauth";
import {
  createGoogleServices,
  type GoogleServices,
} from "../../lib/integrations/google-services";
import {
  attachmentMatches,
  isMailpilotMessageEvent,
  matchesSearchQuery,
} from "../../lib/integrations/gmail/triggers";
import { buildRunWorkflowSingletonKey, JOBS } from "../../lib/queue";
import {
  getRegistry,
  parseStoredWorkflow,
} from "../../lib/workflow/app";
import type { WorkflowRegistry } from "../../lib/workflow/registry";
import type {
  JsonObject,
  RunMode,
  TriggerEvent,
} from "../../lib/workflow/types";

/** Trigger types considered for a `gmail.new_email` event (fan-out). */
export const GMAIL_NEW_EMAIL_TRIGGER_TYPES = [
  "gmail.new_email",
  "gmail.new_email_matching_search",
  "gmail.new_attachment",
] as const;

export const triggerEventSchema = z.object({
  userId: z.string().min(1),
  triggerType: z.string().min(1),
  eventId: z.string().min(1),
  ref: z.record(z.string(), z.unknown()),
  occurredAt: z.string().min(1),
});

export type DispatchAutomation = {
  id: string;
  userId: string;
  /** `automations.trigger_type`; null for rows written before v2 saving landed. */
  triggerType: string | null;
  compiledRule: unknown;
  mode: RunMode;
};

export type DispatchLogger = {
  warn(message: string, context?: Record<string, unknown>): void;
};

export type DispatchEventDeps = {
  registry: WorkflowRegistry;
  loadAutomations(event: TriggerEvent): Promise<DispatchAutomation[]>;
  /** Lazily creates the user's Google clients (only for API-backed triggers). */
  getServices(userId: string): Promise<GoogleServices>;
  enqueueRun(data: { automationId: string; event: TriggerEvent }): Promise<void>;
  logger?: DispatchLogger;
};

const defaultLogger: DispatchLogger = {
  warn(message, context) {
    console.warn(`[dispatch-event] ${message}`, context ?? {});
  },
};

/** Build the canonical event emitted by Gmail sync for one message. */
export function gmailNewEmailEvent(
  userId: string,
  gmailId: string,
  occurredAt: string = new Date().toISOString(),
): TriggerEvent {
  return {
    userId,
    triggerType: "gmail.new_email",
    eventId: gmailId,
    ref: { gmailId },
    occurredAt,
  };
}

function candidateTriggerTypes(event: TriggerEvent): readonly string[] {
  return event.triggerType === "gmail.new_email"
    ? GMAIL_NEW_EMAIL_TRIGGER_TYPES
    : [event.triggerType];
}

async function loadMatchingAutomations(
  event: TriggerEvent,
): Promise<DispatchAutomation[]> {
  const candidates = [...candidateTriggerTypes(event)];
  const triggerFilter =
    event.triggerType === "gmail.new_email"
      ? or(
          inArray(schema.automations.trigger_type, candidates),
          // Defensive: allow rows from before saving started writing trigger_type.
          isNull(schema.automations.trigger_type),
        )
      : inArray(schema.automations.trigger_type, candidates);

  const rows = await db
    .select({
      id: schema.automations.id,
      userId: schema.automations.user_id,
      triggerType: schema.automations.trigger_type,
      compiledRule: schema.automations.compiled_rule,
      mode: schema.automations.mode,
    })
    .from(schema.automations)
    .where(
      and(
        eq(schema.automations.user_id, event.userId),
        eq(schema.automations.enabled, true),
        triggerFilter,
      ),
    );

  return rows;
}

export function createDispatchEventDeps(
  boss: PgBoss,
  overrides: Partial<DispatchEventDeps> = {},
): DispatchEventDeps {
  return {
    registry: overrides.registry ?? getRegistry(),
    loadAutomations: overrides.loadAutomations ?? loadMatchingAutomations,
    getServices: overrides.getServices ?? createGoogleServices,
    enqueueRun:
      overrides.enqueueRun ??
      (async (data) => {
        await boss.send(JOBS.RUN_WORKFLOW, data, {
          singletonKey: buildRunWorkflowSingletonKey(
            data.automationId,
            data.event.eventId,
          ),
        });
      }),
    logger: overrides.logger,
  };
}

/**
 * Return true when the automation should be enqueued. Cheap synchronous
 * prefilters run first; only the API-backed Gmail triggers call Google.
 */
async function passesPrefilters(
  triggerType: string,
  config: JsonObject,
  event: TriggerEvent,
  registry: WorkflowRegistry,
  getServices: () => Promise<GoogleServices>,
  isMailpilot: () => Promise<boolean>,
  logger: DispatchLogger,
): Promise<boolean> {
  let trigger;
  try {
    trigger = registry.getTrigger(triggerType);
  } catch (error) {
    logger.warn("skipping automation with an unknown trigger", {
      automationTrigger: triggerType,
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }

  const parsed = trigger.configSchema.safeParse(config);
  if (!parsed.success) {
    logger.warn("skipping automation with invalid trigger config", {
      triggerType,
      error: parsed.error.message,
    });
    return false;
  }

  if (trigger.matches && !trigger.matches(parsed.data, event)) return false;

  // Loop guard: never start a new-email workflow from mailpilot's own output.
  // The check is cached per event by the caller.
  if (
    (GMAIL_NEW_EMAIL_TRIGGER_TYPES as readonly string[]).includes(
      triggerType,
    ) &&
    (await isMailpilot())
  ) {
    return false;
  }

  if (triggerType === "gmail.new_email_matching_search") {
    const { gmail } = await getServices();
    const query = (parsed.data as { query?: unknown }).query;
    if (typeof query !== "string") return false;
    return matchesSearchQuery(gmail, query, event.eventId);
  }

  if (triggerType === "gmail.new_attachment") {
    const { gmail } = await getServices();
    return attachmentMatches(
      gmail,
      event.eventId,
      parsed.data as { filenameContains?: string; mimeType?: string },
    );
  }

  return true;
}

/**
 * Dispatch one event. Returns the number of `run-workflow` jobs enqueued.
 * A missing Google connection is logged and skipped: no Google-backed trigger
 * can match without it.
 */
export async function dispatchEvent(
  event: TriggerEvent,
  deps: DispatchEventDeps,
): Promise<number> {
  const logger = deps.logger ?? defaultLogger;
  const candidates = candidateTriggerTypes(event);
  const stored = await deps.loadAutomations(event);

  // One set of Google clients per event, created only if an API-backed
  // trigger (search / attachment) needs it.
  let servicesPromise: Promise<GoogleServices> | null = null;
  const getServices = (): Promise<GoogleServices> => {
    servicesPromise ??= deps.getServices(event.userId);
    return servicesPromise;
  };

  // Computed at most once per event, only when a new-email trigger is checked.
  let mailpilotPromise: Promise<boolean> | null = null;
  const isMailpilot = (): Promise<boolean> => {
    mailpilotPromise ??= getServices().then(({ gmail }) =>
      isMailpilotMessageEvent(gmail, event),
    );
    return mailpilotPromise;
  };

  let enqueued = 0;
  for (const automation of stored) {
    let triggerType: string;
    let workflow;
    try {
      workflow = parseStoredWorkflow(automation.compiledRule);
      triggerType = automation.triggerType ?? workflow.trigger.type;
    } catch (error) {
      logger.warn("skipping automation with an unparseable rule", {
        automationId: automation.id,
        error: error instanceof Error ? error.message : String(error),
      });
      continue;
    }

    // The parsed document is authoritative for what the runner will execute.
    if (workflow.trigger.type !== triggerType) triggerType = workflow.trigger.type;
    if (!candidates.includes(triggerType)) continue;

    try {
      const keep = await passesPrefilters(
        triggerType,
        workflow.trigger.config,
        event,
        deps.registry,
        getServices,
        isMailpilot,
        logger,
      );
      if (!keep) continue;
    } catch (error) {
      if (error instanceof GoogleNotConnectedError) {
        logger.warn("Google account is not connected; skipping message", {
          userId: event.userId,
          eventId: event.eventId,
        });
        continue;
      }
      throw error;
    }

    await deps.enqueueRun({ automationId: automation.id, event });
    enqueued += 1;
  }

  return enqueued;
}

/** Run one `dispatch-event` job. Exported for focused tests. */
export async function runDispatchEventJob(
  job: Job<unknown>,
  deps: DispatchEventDeps,
): Promise<void> {
  const parsed = triggerEventSchema.safeParse(job.data);
  if (!parsed.success) {
    (deps.logger ?? defaultLogger).warn("ignoring invalid job data", {
      error: z.prettifyError(parsed.error),
    });
    return;
  }

  const event = {
    ...parsed.data,
    ref: parsed.data.ref as JsonObject,
  } satisfies TriggerEvent;

  const enqueued = await dispatchEvent(event, deps);
  const logger = deps.logger;
  if (enqueued === 0) {
    logger?.warn("no automation matched the event", {
      userId: event.userId,
      triggerType: event.triggerType,
      eventId: event.eventId,
    });
  }
}

export async function registerDispatchEventJob(boss: PgBoss): Promise<void> {
  const deps = createDispatchEventDeps(boss);
  await boss.work<unknown>(JOBS.DISPATCH_EVENT, async (jobs: Job<unknown>[]) => {
    for (const job of jobs) {
      await runDispatchEventJob(job, deps);
    }
  });
  console.log(`[worker] registered ${JOBS.DISPATCH_EVENT}`);
}
