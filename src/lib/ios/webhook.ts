/**
 * `POST /api/ios/event` — the iPhone Shortcuts webhook.
 *
 * Flow:
 *   bearer token → hash lookup → rate limit → validate ≤16 KB JSON body →
 *   build one `TriggerEvent` → run every matching enabled workflow in-process
 *   (synchronously, because the response carries the commands the phone must
 *   perform) → `{ ok, ran, commands, message }`.
 *
 * Time budget (20 s by default): a Shortcut cannot wait forever, and a run may
 * include an LLM call. Workflows run one after another. If the budget runs out
 * mid-run, that run continues in the background and the response returns the
 * commands collected so far; workflows that have **not started** are enqueued
 * as durable `run-workflow` jobs (pg-boss). Enqueueing only not-yet-started
 * automations avoids two processes executing the same run concurrently. This is
 * the reliable option: a background in-process promise can die with the server,
 * whereas a queued job is retried by the worker.
 *
 * Dedupe: `message_received` events use a content+minute event id (see
 * `event.ts`), so a Shortcut retry is absorbed by the runner's run-per-event
 * uniqueness.
 */
import { and, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { automations } from "@/lib/db/schema";
import { integrations } from "@/lib/integrations";
import { iosIntegration } from "@/lib/integrations/ios";
import { createIosAwareContextFactory } from "@/lib/ios/context";
import {
  createIosCommandCollector,
  type IosCommand,
  type IosCommandCollector,
} from "@/lib/ios/commands";
import {
  buildIosTriggerEvent,
  describeBodyError,
  IOS_EVENT_MAX_BYTES,
  iosWebhookBodySchema,
} from "@/lib/ios/event";
import {
  createRateLimiter,
  type RateLimiter,
} from "@/lib/ios/rate-limit";
import {
  createDrizzleIosTokenStore,
  hashIosToken,
  verifyToken,
  type IosTokenStore,
} from "@/lib/ios/tokens";
import {
  buildRunWorkflowSingletonKey,
  getBoss,
  JOBS,
} from "@/lib/queue";
import {
  getRegistry,
  parseStoredWorkflow,
  runForEvent,
  type AutomationForEvent,
} from "@/lib/workflow/app";
import { createStepContextFactory } from "@/lib/workflow/context";
import {
  createRegistry,
  type WorkflowRegistry,
} from "@/lib/workflow/registry";
import type {
  RunMode,
  TriggerEvent,
  WorkflowRunResult,
} from "@/lib/workflow/types";

export const IOS_WEBHOOK_BUDGET_MS = 20_000;

/** One stored automation candidate, before trigger-config filtering. */
export type IosStoredAutomation = {
  id: string;
  userId: string;
  version: number;
  mode: RunMode;
  compiledRule: unknown;
};

export type IosWebhookLogger = {
  warn(message: string, context?: Record<string, unknown>): void;
};

export type IosWebhookDeps = {
  store: IosTokenStore;
  registry: WorkflowRegistry;
  limiter: RateLimiter;
  loadAutomations(event: TriggerEvent): Promise<IosStoredAutomation[]>;
  run(
    automation: AutomationForEvent,
    event: TriggerEvent,
    collector: IosCommandCollector,
  ): Promise<WorkflowRunResult>;
  enqueue(automationId: string, event: TriggerEvent): Promise<void>;
  now(): Date;
  budgetMs: number;
  logger?: IosWebhookLogger;
};

const defaultLogger: IosWebhookLogger = {
  warn(message, context) {
    console.warn(`[ios-webhook] ${message}`, context ?? {});
  },
};

/**
 * Default database-backed loader. It only picks automations whose stored
 * `trigger_type` already matches; config `matches()` runs per row in
 * `runIosEvent` after the workflow document is parsed.
 */
async function loadMatchingAutomations(
  event: TriggerEvent,
): Promise<IosStoredAutomation[]> {
  const rows = await getDb()
    .select({
      id: automations.id,
      userId: automations.user_id,
      version: automations.version,
      mode: automations.mode,
      compiledRule: automations.compiled_rule,
    })
    .from(automations)
    .where(
      and(
        eq(automations.user_id, event.userId),
        eq(automations.enabled, true),
        eq(automations.trigger_type, event.triggerType),
      ),
    );

  return rows;
}

async function runInProcess(
  automation: AutomationForEvent,
  event: TriggerEvent,
  collector: IosCommandCollector,
): Promise<WorkflowRunResult> {
  return runForEvent(automation, event, {
    registry: getIosRegistry(),
    createContext: createIosAwareContextFactory(
      createStepContextFactory(),
      collector,
    ),
  });
}

/**
 * `src/lib/integrations/index.ts` is orchestrator-owned and may not list `ios`
 * yet. Fall back to a registry composed with the iPhone integration so the
 * webhook works before that registration lands; once it is registered, the
 * shared registry is used as-is.
 */
let iosRegistryFallback: WorkflowRegistry | null = null;

function getIosRegistry(): WorkflowRegistry {
  const shared = getRegistry();
  try {
    shared.getTrigger("ios.message_received");
    return shared;
  } catch {
    iosRegistryFallback ??= createRegistry([
      ...integrations.filter((integration) => integration.id !== "ios"),
      iosIntegration,
    ]);
    return iosRegistryFallback;
  }
}

async function enqueueRun(
  automationId: string,
  event: TriggerEvent,
): Promise<void> {
  const boss = await getBoss();
  await boss.send(
    JOBS.RUN_WORKFLOW,
    { automationId, event },
    {
      singletonKey: buildRunWorkflowSingletonKey(automationId, event.eventId),
    },
  );
}

let defaultDeps: IosWebhookDeps | null = null;

/** Process-wide deps (one rate limiter per server process). */
export function getDefaultIosWebhookDeps(): IosWebhookDeps {
  defaultDeps ??= createIosWebhookDeps();
  return defaultDeps;
}

export function createIosWebhookDeps(
  overrides: Partial<IosWebhookDeps> = {},
): IosWebhookDeps {
  return {
    store: overrides.store ?? createDrizzleIosTokenStore(getDb()),
    registry: overrides.registry ?? getIosRegistry(),
    limiter: overrides.limiter ?? createRateLimiter(),
    loadAutomations: overrides.loadAutomations ?? loadMatchingAutomations,
    run: overrides.run ?? runInProcess,
    enqueue: overrides.enqueue ?? enqueueRun,
    now: overrides.now ?? (() => new Date()),
    budgetMs: overrides.budgetMs ?? IOS_WEBHOOK_BUDGET_MS,
    logger: overrides.logger,
  };
}

export type DispatchIosResult = {
  /** Workflows whose run finished (or failed) inside the response budget. */
  ran: number;
  /** Commands produced by those runs, in order. */
  commands: IosCommand[];
  /** Workflows still running or handed to the durable queue. */
  pending: number;
};

const TIMEOUT = Symbol("ios-run-timeout");

function raceWithTimeout<T>(
  promise: Promise<T>,
  ms: number,
): Promise<T | typeof TIMEOUT> {
  if (ms <= 0) return Promise.resolve(TIMEOUT);

  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<typeof TIMEOUT>((resolve) => {
      timer = setTimeout(() => resolve(TIMEOUT), ms);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/**
 * Run every enabled workflow matching `event`, enforcing the overall budget.
 * Exported so the webhook can be tested without a real database or runner.
 */
export async function runIosEvent(
  event: TriggerEvent,
  deps: IosWebhookDeps,
): Promise<DispatchIosResult> {
  const logger = deps.logger ?? defaultLogger;
  const stored = await deps.loadAutomations(event);
  const trigger = deps.registry.getTrigger(event.triggerType);

  const matching: AutomationForEvent[] = [];
  for (const row of stored) {
    if (row.userId !== event.userId) continue;

    let workflow;
    try {
      workflow = parseStoredWorkflow(row.compiledRule);
    } catch (error) {
      logger.warn("skipping automation with an unparseable workflow", {
        automationId: row.id,
        error: error instanceof Error ? error.message : String(error),
      });
      continue;
    }
    if (workflow.trigger.type !== event.triggerType) continue;

    const config = trigger.configSchema.safeParse(workflow.trigger.config);
    if (!config.success) {
      logger.warn("skipping automation with invalid trigger config", {
        automationId: row.id,
        triggerType: event.triggerType,
      });
      continue;
    }
    if (trigger.matches && !trigger.matches(config.data, event)) continue;

    matching.push({
      id: row.id,
      userId: row.userId,
      version: row.version,
      mode: row.mode,
      workflow,
    });
  }

  const commands: IosCommand[] = [];
  let ran = 0;
  let pending = 0;
  const deadline = Date.now() + deps.budgetMs;
  let index = 0;

  for (; index < matching.length; index += 1) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;

    const automation = matching[index];
    const collector = createIosCommandCollector();

    try {
      const outcome = await raceWithTimeout(
        deps.run(automation, event, collector),
        remaining,
      );

      if (outcome === TIMEOUT) {
        // This run keeps going in-process; its commands cannot reach the
        // response anymore, so do not enqueue it (that would double-run it).
        pending += 1;
        index += 1;
        break;
      }

      ran += 1;
      commands.push(...collector.list());
    } catch (error) {
      logger.warn("workflow run failed; queueing a retry", {
        automationId: automation.id,
        eventId: event.eventId,
        error: error instanceof Error ? error.message : String(error),
      });
      ran += 1;
      if (await enqueueSafely(automation.id, event, deps.enqueue, logger)) {
        pending += 1;
      }
    }
  }

  // Only automations that never started are queued.
  for (const automation of matching.slice(index)) {
    if (await enqueueSafely(automation.id, event, deps.enqueue, logger)) {
      pending += 1;
    }
  }

  return { ran, commands, pending };
}

async function enqueueSafely(
  automationId: string,
  event: TriggerEvent,
  enqueue: (automationId: string, event: TriggerEvent) => Promise<void>,
  logger: IosWebhookLogger,
): Promise<boolean> {
  try {
    await enqueue(automationId, event);
    return true;
  } catch (error) {
    logger.warn("could not enqueue the remaining iOS workflow", {
      automationId,
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return Response.json(body, {
    status,
    headers: { "cache-control": "no-store", ...headers },
  });
}

function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header) return null;
  const match = header.match(/^Bearer\s+(\S+)\s*$/i);
  return match?.[1] ?? null;
}

function clientIp(request: Request): string {
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip")?.trim() ||
    "local"
  );
}

function rateLimited(retryAfterSeconds: number): Response {
  return jsonResponse(
    {
      ok: false,
      error: `Too many requests — try again in ${retryAfterSeconds}s`,
    },
    429,
    { "retry-after": String(retryAfterSeconds) },
  );
}

function successMessage(result: DispatchIosResult, triggerType: string): string {
  if (result.ran === 0 && result.pending === 0) {
    return `No enabled automation matched ${triggerType}.`;
  }

  const ran = `${result.ran} workflow${result.ran === 1 ? "" : "s"}`;
  const background =
    result.pending > 0
      ? ` ${result.pending} more ${result.pending === 1 ? "is" : "are"} still running in the background.`
      : "";
  const commands =
    result.commands.length > 0
      ? ` ${result.commands.length} iPhone command${result.commands.length === 1 ? "" : "s"} ready.`
      : " No iPhone commands were queued.";

  return `Ran ${ran}.${commands}${background}`;
}

/**
 * The route handler body. Injectable deps let tests exercise auth, validation,
 * rate limiting and the run budget without Postgres or the real runner.
 */
export async function handleIosEvent(
  request: Request,
  deps: IosWebhookDeps = getDefaultIosWebhookDeps(),
): Promise<Response> {
  const logger = deps.logger ?? defaultLogger;
  const now = deps.now();
  const token = bearerToken(request);

  if (!token) {
    const missingLimit = deps.limiter.consume(`auth:${clientIp(request)}`, now);
    if (!missingLimit.allowed) {
      return rateLimited(missingLimit.retryAfterSeconds);
    }
    return jsonResponse(
      {
        ok: false,
        error: "Missing Authorization header. Use: Authorization: Bearer <token>",
      },
      401,
    );
  }

  const identity = await verifyToken(deps.store, token, { now: () => now });
  if (!identity) {
    // Limit invalid-token attempts per IP so a token cannot be brute-forced.
    const authLimit = deps.limiter.consume(`auth:${clientIp(request)}`, now);
    if (!authLimit.allowed) {
      return rateLimited(authLimit.retryAfterSeconds);
    }
    return jsonResponse({ ok: false, error: "Invalid or revoked token" }, 401);
  }

  const tokenLimit = deps.limiter.consume(`token:${hashIosToken(token)}`, now);
  if (!tokenLimit.allowed) {
    return rateLimited(tokenLimit.retryAfterSeconds);
  }

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > IOS_EVENT_MAX_BYTES) {
    return jsonResponse(
      { ok: false, error: "Request body is larger than 16 KB" },
      400,
    );
  }

  let text: string;
  try {
    text = await request.text();
  } catch {
    return jsonResponse({ ok: false, error: "Could not read the request body" }, 400);
  }
  if (text.length > IOS_EVENT_MAX_BYTES) {
    return jsonResponse(
      { ok: false, error: "Request body is larger than 16 KB" },
      400,
    );
  }

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return jsonResponse({ ok: false, error: "Body must be valid JSON" }, 400);
  }

  const parsed = iosWebhookBodySchema.safeParse(json);
  if (!parsed.success) {
    return jsonResponse(
      { ok: false, error: describeBodyError(parsed.error) },
      400,
    );
  }

  const event = buildIosTriggerEvent(parsed.data, identity.userId, now);

  try {
    const result = await runIosEvent(event, deps);
    return jsonResponse({
      ok: true,
      ran: result.ran,
      commands: result.commands,
      message: successMessage(result, event.triggerType),
    });
  } catch (error) {
    logger.warn("iOS event failed", {
      userId: identity.userId,
      triggerType: event.triggerType,
      error: error instanceof Error ? error.message : String(error),
    });
    return jsonResponse(
      {
        ok: false,
        error: "Could not run the matching automations. Please try again.",
      },
      500,
    );
  }
}
