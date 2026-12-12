/**
 * `markets-scan`: check price alerts every 5 minutes.
 *
 * Why a scan job: the public sources have no webhooks. Each enabled
 * `markets.price_alert` automation names a symbol and a condition. The job:
 *
 * 1. normalizes the symbol and skips it when its market is closed (crypto is
 *    24/7), so we do not poll a closed exchange;
 * 2. fetches each distinct instrument once per tick (shared across users/tests)
 *    through the 5-minute quote cache;
 * 3. fires a `TriggerEvent` only when the condition becomes true while the
 *    alert is armed, then disarms it. When the condition is false again the
 *    alert re-arms. The armed flag lives in `scan_state`:
 *
 *      key   = `markets.alert:<automationId>`
 *      value = { armed, lastPrice, lastChangePct, lastFiredAt, lastCheckedAt }
 *
 * The quote snapshot goes into `event.ref` (symbol, name, price, currency,
 * changePct, at) so the trigger's `hydrate` is CPU-only. Dispatch then applies
 * the trigger's `matches()` (same normalized symbol) before running.
 *
 * Registration (orchestrator, in `src/worker/index.ts`):
 *
 *   import { registerMarketsScanJob } from "./jobs/markets-scan";
 *   ...
 *   await registerMarketsScanJob(boss);
 *
 * The register function creates/schedules its own queue, so the job name does
 * not need to be added to `JOBS`.
 */
import { createHash } from "node:crypto";

import { and, eq, inArray } from "drizzle-orm";
import type { Job, PgBoss } from "pg-boss";

import { db, schema } from "../../lib/db";
import {
  defaultMarketService,
  type MarketService,
} from "../../lib/integrations/markets/providers";
import {
  evaluateQuoteCondition,
  isMarketOpen,
  type MarketInstrument,
  type MarketQuote,
  normalizeSymbol,
} from "../../lib/integrations/markets/shared";
import {
  priceAlertConfigSchema,
  type PriceAlertConfig,
} from "../../lib/integrations/markets/triggers";
import { JOBS } from "../../lib/queue";
import { parseStoredWorkflow } from "../../lib/workflow/app";
import type {
  TriggerEvent,
  Workflow,
} from "../../lib/workflow/types";

export const MARKETS_SCAN_JOB = "markets-scan";
export const MARKETS_SCAN_CRON = "*/5 * * * *";

export const MARKETS_SCAN_TRIGGER_TYPES = ["markets.price_alert"] as const;

export type MarketsScanAutomation = {
  id: string;
  userId: string;
  triggerType: string;
  workflow: Workflow;
};

export type AlertState = {
  /** True = waiting for the condition to become true. */
  armed: boolean;
  lastPrice: number | null;
  lastChangePct: number | null;
  lastFiredAt: string | null;
  lastCheckedAt: string | null;
};

export type MarketsScanLogger = {
  warn(message: string, context?: Record<string, unknown>): void;
};

export type MarketsScanDeps = {
  loadAutomations(): Promise<MarketsScanAutomation[]>;
  /** Quote for a user-typed symbol; the default service caches for 5 minutes. */
  quote(symbol: string): Promise<MarketQuote>;
  getAlertState(userId: string, key: string): Promise<AlertState | null>;
  setAlertState(userId: string, key: string, value: AlertState): Promise<void>;
  enqueueEvent(event: TriggerEvent): Promise<void>;
  now?(): Date;
  logger?: MarketsScanLogger;
};

export type MarketsScanResult = {
  automations: number;
  instruments: number;
  dispatched: number;
};

const defaultLogger: MarketsScanLogger = {
  warn(message, context) {
    console.warn(`[markets-scan] ${message}`, context ?? {});
  },
};

/** `scan_state` key for one automation's armed flag. */
export function alertStateKey(automationId: string): string {
  return `markets.alert:${automationId}`;
}

function parseAlertState(
  value: Record<string, unknown> | null | undefined,
): AlertState | null {
  if (!value) return null;
  return {
    armed: value.armed !== false,
    lastPrice: typeof value.lastPrice === "number" ? value.lastPrice : null,
    lastChangePct:
      typeof value.lastChangePct === "number" ? value.lastChangePct : null,
    lastFiredAt:
      typeof value.lastFiredAt === "string" ? value.lastFiredAt : null,
    lastCheckedAt:
      typeof value.lastCheckedAt === "string" ? value.lastCheckedAt : null,
  };
}

/**
 * Deterministic event id for one crossing. `firedAt` (the scan tick) keeps two
 * separate crossings of the same price/time distinct while still making a
 * retried enqueue within the same tick idempotent.
 */
export function priceAlertEventId(
  userId: string,
  automationId: string,
  quote: Pick<MarketQuote, "symbol" | "price" | "at">,
  firedAt: string,
): string {
  return createHash("sha1")
    .update(
      `${userId}:${automationId}:${quote.symbol}:${quote.price}:${quote.at}:${firedAt}`,
    )
    .digest("hex");
}

export function buildPriceAlertEvent(
  automation: MarketsScanAutomation,
  quote: MarketQuote,
  firedAt: string,
): TriggerEvent {
  return {
    userId: automation.userId,
    triggerType: "markets.price_alert",
    eventId: priceAlertEventId(automation.userId, automation.id, quote, firedAt),
    ref: {
      symbol: quote.symbol,
      name: quote.name,
      price: quote.price,
      currency: quote.currency,
      changePct: quote.changePct,
      at: quote.at,
    },
    occurredAt: quote.at,
  };
}

// ---------------------------------------------------------------------------
// Default wiring
// ---------------------------------------------------------------------------

async function loadMarketAutomations(): Promise<MarketsScanAutomation[]> {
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
        inArray(schema.automations.trigger_type, [...MARKETS_SCAN_TRIGGER_TYPES]),
      ),
    );

  const automations: MarketsScanAutomation[] = [];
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
      // A broken rule must not stop the scan for everyone else.
    }
  }
  return automations;
}

async function getAlertState(
  userId: string,
  key: string,
): Promise<AlertState | null> {
  const rows = await db
    .select({ value: schema.scanState.value })
    .from(schema.scanState)
    .where(
      and(
        eq(schema.scanState.user_id, userId),
        eq(schema.scanState.key, key),
      ),
    )
    .limit(1);
  return parseAlertState(rows[0]?.value);
}

async function setAlertState(
  userId: string,
  key: string,
  value: AlertState,
): Promise<void> {
  await db
    .insert(schema.scanState)
    .values({ user_id: userId, key, value: { ...value } })
    .onConflictDoUpdate({
      target: [schema.scanState.user_id, schema.scanState.key],
      set: { value: { ...value } },
    });
}

export function createMarketsScanDeps(
  boss: PgBoss,
  overrides: Partial<MarketsScanDeps> = {},
): MarketsScanDeps {
  const service: MarketService = defaultMarketService;
  return {
    loadAutomations: overrides.loadAutomations ?? loadMarketAutomations,
    quote: overrides.quote ?? ((symbol) => service.quote(symbol)),
    getAlertState: overrides.getAlertState ?? getAlertState,
    setAlertState: overrides.setAlertState ?? setAlertState,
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
// Scan
// ---------------------------------------------------------------------------

type ResolvedAlert = {
  automation: MarketsScanAutomation;
  config: PriceAlertConfig;
  instrument: MarketInstrument;
};

export async function scanMarkets(
  deps: MarketsScanDeps,
): Promise<MarketsScanResult> {
  const logger = deps.logger ?? defaultLogger;
  const now = deps.now?.() ?? new Date();
  const nowIso = now.toISOString();

  const automations = await deps.loadAutomations();
  const alerts: ResolvedAlert[] = [];

  for (const automation of automations) {
    const parsed = priceAlertConfigSchema.safeParse(
      automation.workflow.trigger.config,
    );
    if (!parsed.success) {
      logger.warn("skipping a price alert with an invalid config", {
        automationId: automation.id,
      });
      continue;
    }

    let instrument: MarketInstrument;
    try {
      instrument = normalizeSymbol(parsed.data.symbol);
    } catch (error) {
      logger.warn("skipping a price alert with an invalid symbol", {
        automationId: automation.id,
        error: error instanceof Error ? error.message : String(error),
      });
      continue;
    }

    // A closed exchange is not polled; the alert stays armed and is checked
    // again at the next tick inside its market hours.
    if (!isMarketOpen(instrument, now)) continue;

    alerts.push({ automation, config: parsed.data, instrument });
  }

  // Fetch each distinct instrument once per tick.
  const quotes = new Map<string, Promise<MarketQuote>>();
  let dispatched = 0;

  for (const { automation, config, instrument } of alerts) {
    const quoteKey = `${instrument.provider}:${instrument.providerId}`;
    let pending = quotes.get(quoteKey);
    if (!pending) {
      pending = deps.quote(config.symbol);
      quotes.set(quoteKey, pending);
    }

    let quote: MarketQuote;
    try {
      quote = await pending;
    } catch (error) {
      logger.warn("could not fetch a market quote", {
        automationId: automation.id,
        symbol: config.symbol,
        error: error instanceof Error ? error.message : String(error),
      });
      continue;
    }

    const key = alertStateKey(automation.id);
    let state: AlertState | null;
    try {
      state = await deps.getAlertState(automation.userId, key);
    } catch (error) {
      logger.warn("could not read an alert state", {
        automationId: automation.id,
        error: error instanceof Error ? error.message : String(error),
      });
      continue;
    }

    const armed = state?.armed ?? true;
    const conditionTrue = evaluateQuoteCondition(
      config.condition,
      config.value,
      quote,
    );

    let nextArmed = armed;
    let lastFiredAt = state?.lastFiredAt ?? null;

    if (conditionTrue && armed) {
      const event = buildPriceAlertEvent(automation, quote, nowIso);
      try {
        await deps.enqueueEvent(event);
        dispatched += 1;
        nextArmed = false;
        lastFiredAt = nowIso;
      } catch (error) {
        logger.warn("could not enqueue a price alert", {
          automationId: automation.id,
          error: error instanceof Error ? error.message : String(error),
        });
        continue;
      }
    } else if (!conditionTrue && !armed) {
      // The condition is false again: re-arm for the next crossing.
      nextArmed = true;
    }

    try {
      await deps.setAlertState(automation.userId, key, {
        armed: nextArmed,
        lastPrice: quote.price,
        lastChangePct: quote.changePct,
        lastFiredAt,
        lastCheckedAt: nowIso,
      });
    } catch (error) {
      logger.warn("could not save an alert state", {
        automationId: automation.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return {
    automations: automations.length,
    instruments: quotes.size,
    dispatched,
  };
}

export async function runMarketsScanJob(
  _job: Job<unknown>,
  deps: MarketsScanDeps,
): Promise<void> {
  const result = await scanMarkets(deps);
  if (result.dispatched > 0) {
    console.log(
      `[markets-scan] automations=${result.automations} instruments=${result.instruments} dispatched=${result.dispatched}`,
    );
  }
}

export async function registerMarketsScanJob(boss: PgBoss): Promise<void> {
  const deps = createMarketsScanDeps(boss);
  // Self-contained registration: the queue must exist before `work()`. Adding
  // MARKETS_SCAN_JOB to the worker's JOBS list also creates it (idempotent).
  await boss.createQueue(MARKETS_SCAN_JOB);
  await boss.work<unknown>(MARKETS_SCAN_JOB, async (jobs: Job<unknown>[]) => {
    for (const job of jobs) {
      await runMarketsScanJob(job, deps);
    }
  });

  await boss.schedule(MARKETS_SCAN_JOB, MARKETS_SCAN_CRON, null, {
    key: MARKETS_SCAN_JOB,
    singletonKey: MARKETS_SCAN_JOB,
  });
  console.log(
    `[worker] registered ${MARKETS_SCAN_JOB}; scheduled every 5 minutes`,
  );
}
