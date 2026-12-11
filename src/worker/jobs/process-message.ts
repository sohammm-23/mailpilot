import { and, eq } from "drizzle-orm";
import type { Job, PgBoss } from "pg-boss";
import { z } from "zod";

import {
  runActions,
  type RunActionsMode,
} from "../../lib/actions";
import { db, schema } from "../../lib/db";
import {
  evaluateRules,
  parseRule,
  type CompiledRule,
  type SemanticAnswerer,
} from "../../lib/engine";
import { getMessage } from "../../lib/google/gmail";
import { GoogleNotConnectedError } from "../../lib/google/oauth";
import type { LLMProvider } from "../../lib/llm/types";
import { fetchLabelIndex, withLabelNames } from "../../lib/pipeline/labels";
import {
  createCachedSemanticAnswerer,
  type AnswerCache,
} from "../../lib/pipeline/semantic";
import {
  getUserServices,
  type UserServices,
} from "../../lib/pipeline/services";
import { JOBS } from "../../lib/queue";
import { gmailNewEmailEvent } from "./dispatch-event";

export const processMessageJobData = z.object({
  userId: z.string().min(1),
  gmailId: z.string().min(1),
});

export type ProcessMessageLogger = {
  warn(message: string, context?: Record<string, unknown>): void;
};

/** The subset of an `automations` row this job needs. */
export type ProcessMessageAutomation = {
  id: string;
  name: string;
  compiled_rule: unknown;
  mode: RunActionsMode;
};

export type ProcessMessageDeps = {
  /** Enabled automations for the user, as stored. */
  loadEnabledAutomations(
    userId: string,
  ): Promise<ProcessMessageAutomation[]>;
  /** Gmail/Calendar clients + action store + lazily-resolved LLM provider. */
  getServices(userId: string): Promise<UserServices>;
  /** Injectable for tests; defaults to the real action runner. */
  runActions?: typeof runActions;
  /** Injectable cache adapter; production writes to `llm_cache`. */
  answerCache?: AnswerCache;
  logger?: ProcessMessageLogger;
};

const defaultLogger: ProcessMessageLogger = {
  warn(message, context) {
    console.warn(`[process-message] ${message}`, context ?? {});
  },
};

async function loadEnabledAutomations(
  userId: string,
): Promise<ProcessMessageAutomation[]> {
  return db
    .select({
      id: schema.automations.id,
      name: schema.automations.name,
      compiled_rule: schema.automations.compiled_rule,
      mode: schema.automations.mode,
    })
    .from(schema.automations)
    .where(
      and(
        eq(schema.automations.user_id, userId),
        eq(schema.automations.enabled, true),
      ),
    );
}

const defaultDeps: ProcessMessageDeps = {
  loadEnabledAutomations,
  getServices: getUserServices,
};

type ParsedAutomation = {
  id: string;
  name: string;
  mode: RunActionsMode;
  rule: CompiledRule;
};

/**
 * Evaluate one freshly-arrived message against the user's enabled automations
 * and run the actions of every matching rule.
 *
 * The message body is fetched here and only lives in memory: bodies are never
 * stored. All semantic questions for the email are answered in ONE LLM call.
 *
 * Failure policy: an LLM rate-limit/provider error propagates so pg-boss retries
 * with backoff. A missing Google connection is logged and the job completes.
 */
export async function processMessage(
  userId: string,
  gmailId: string,
  deps: ProcessMessageDeps = defaultDeps,
): Promise<void> {
  const logger = deps.logger ?? defaultLogger;

  const stored = await deps.loadEnabledAutomations(userId);

  const automations: ParsedAutomation[] = [];
  for (const automation of stored) {
    try {
      automations.push({
        id: automation.id,
        name: automation.name,
        mode: automation.mode,
        rule: parseRule(automation.compiled_rule),
      });
    } catch (error) {
      // A broken stored rule must never block the user's other automations.
      logger.warn("skipping automation with an invalid compiled rule", {
        automationId: automation.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  if (automations.length === 0) return;

  let services: UserServices;
  try {
    services = await deps.getServices(userId);
  } catch (error) {
    if (error instanceof GoogleNotConnectedError) {
      logger.warn("Google account is not connected; skipping message", {
        userId,
        gmailId,
      });
      return;
    }
    throw error;
  }

  // A name → id index (plus the reverse) lets `has_label` rules that store
  // label NAMES match Gmail label IDs. Built once per job run.
  const labelIndex = await fetchLabelIndex(services.gmail);
  const email = await getMessage(services.gmail, gmailId);
  const evaluationEmail = withLabelNames(email, labelIndex);

  let llmPromise: Promise<LLMProvider> | null = null;
  const getLlm = (): Promise<LLMProvider> => {
    llmPromise ??= services.getLlm();
    return llmPromise;
  };

  // Build the cached answerer lazily: rules with no semantic conditions never
  // need an LLM provider at all.
  let answerer: SemanticAnswerer | null = null;
  const answer: SemanticAnswerer = async (facts, questions) => {
    if (!answerer) {
      answerer = createCachedSemanticAnswerer(
        userId,
        await getLlm(),
        deps.answerCache,
      );
    }
    return answerer(facts, questions);
  };

  // ONE LLM call per email: evaluateRules batches every unresolved question.
  const evaluations = await evaluateRules(
    automations.map((automation) => ({
      id: automation.id,
      rule: automation.rule,
    })),
    evaluationEmail,
    answer,
  );

  const byId = new Map(
    automations.map((automation) => [automation.id, automation]),
  );
  const run = deps.runActions ?? runActions;

  for (const evaluation of evaluations) {
    if (!evaluation.matched) continue;

    const automation = byId.get(evaluation.ruleId);
    if (!automation) continue;

    // Only calendar actions need the provider; resolve it only when present.
    const needsLlm = automation.rule.actions.some(
      (action) => action.type === "create_calendar_event",
    );
    const llm = needsLlm ? await getLlm() : undefined;

    await run(
      {
        userId,
        automationId: automation.id,
        mode: automation.mode,
        // Execute against the original facts: the label-name copy is for
        // evaluation only and must not leak into the persisted undo baseline.
        email,
        actions: automation.rule.actions,
        reasons: evaluation.reasons,
      },
      {
        store: services.store,
        gmail: services.gmail,
        calendar: services.calendar,
        llm,
      },
    );
  }
}

/** Run one `process-message` job. Exported so it can be exercised in isolation. */
export async function runProcessMessageJob(
  job: Job<unknown>,
  deps: ProcessMessageDeps = defaultDeps,
): Promise<void> {
  const parsed = processMessageJobData.safeParse(job.data);
  if (!parsed.success) {
    (deps.logger ?? defaultLogger).warn("ignoring invalid job data", {
      error: z.prettifyError(parsed.error),
    });
    return;
  }

  await processMessage(parsed.data.userId, parsed.data.gmailId, deps);
}

/**
 * Register the legacy `process-message` worker.
 *
 * New syncs emit `dispatch-event` directly. Jobs already sitting in the queue
 * (from before this change) are forwarded to `dispatch-event` so they are not
 * lost. The old `processMessage` implementation is kept for its tests and for
 * any code that still calls it directly.
 */
export async function registerProcessMessageJob(boss: PgBoss): Promise<void> {
  await boss.work<unknown>(JOBS.PROCESS_MESSAGE, async (jobs: Job<unknown>[]) => {
    for (const job of jobs) {
      const parsed = processMessageJobData.safeParse(job.data);
      if (!parsed.success) {
        console.warn("[process-message] ignoring invalid job data", {
          error: z.prettifyError(parsed.error),
        });
        continue;
      }

      const event = gmailNewEmailEvent(
        parsed.data.userId,
        parsed.data.gmailId,
      );
      await boss.send(JOBS.DISPATCH_EVENT, event, {
        singletonKey: `${parsed.data.userId}:${parsed.data.gmailId}`,
      });
      console.log(
        `[process-message] forwarded ${parsed.data.gmailId} to ${JOBS.DISPATCH_EVENT}`,
      );
    }
  });

  console.log(
    `[worker] registered ${JOBS.PROCESS_MESSAGE} (forwards to ${JOBS.DISPATCH_EVENT})`,
  );
}
