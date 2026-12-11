/**
 * Facade between the web UI and the backend pipeline. Owned by the orchestrator:
 * the UI calls ONLY these functions for approve/reject/undo; the pipeline worker
 * may change the implementation (e.g. add calendar/llm deps) but must keep these
 * exported names and signatures.
 *
 * v2: compile/dry-run now use the workflow engine. Approve/reject/undo route to
 * the v2 runner when the action-log row is linked to a `workflow_run`, and keep
 * the v1 action layer for rows written before the migration.
 */
import { google, type calendar_v3, type gmail_v1 } from "googleapis";

import {
  approveAction,
  createDrizzleActionStore,
  describeAction,
  rejectAction,
  undoAction,
  type ActionStore,
  type ApproveResult,
  type RejectResult,
  type UndoResult,
} from "@/lib/actions";
import { getDb } from "@/lib/db";
import type { EmailFacts } from "@/lib/email/types";
import {
  evaluateRules,
  type CompiledRule,
} from "@/lib/engine";
import { getPrimaryTimeZone } from "@/lib/google/calendar";
import { getMessage, listRecentMessageIds } from "@/lib/google/gmail";
import { getGoogleClientForUser } from "@/lib/google/oauth";
import {
  LLMProviderError,
  LLMRateLimitError,
  type LLMProvider,
} from "@/lib/llm";
import { getProviderForUser } from "@/lib/llm/router";
import {
  getRegistry,
  getWorkflowRunnerDeps,
  getWorkflowStore,
  isWorkflowDocument,
  resumeApproval,
} from "@/lib/workflow/app";
import { compileWorkflow } from "@/lib/workflow/compiler/compile";
import {
  createStepContextFactory,
  type StepContextFactory,
} from "@/lib/workflow/context";
import { describeWorkflow } from "@/lib/workflow/describe";
import { prepareWorkflowForRun } from "@/lib/workflow/preconditions";
import type { WorkflowRegistry } from "@/lib/workflow/registry";
import { runWorkflow } from "@/lib/workflow/runner";
import {
  createInactiveWorkflowStore,
  type WorkflowStore,
} from "@/lib/workflow/store";
import { undoStep } from "@/lib/workflow/undo";
import type {
  Json,
  JsonObject,
  StepRunRecord,
  TriggerEvent,
  Workflow,
  WorkflowRunResult,
} from "@/lib/workflow/types";

import { fetchLabelIndex, withLabelNames } from "./labels";
import {
  createCachedSemanticAnswerer,
  type AnswerCache,
} from "./semantic";

export type UserServices = {
  gmail: gmail_v1.Gmail;
  calendar: calendar_v3.Calendar;
  store: ActionStore;
  /**
   * Resolves the user's LLM provider on demand: reject/undo (and approve of a
   * non-LLM action) keep working even when no provider key is configured.
   * Repeated calls resolve the same provider.
   */
  getLlm: () => Promise<LLMProvider>;
};

export async function getUserServices(userId: string): Promise<UserServices> {
  const auth = await getGoogleClientForUser(userId);
  let llm: Promise<LLMProvider> | null = null;

  return {
    gmail: google.gmail({ version: "v1", auth }),
    calendar: google.calendar({ version: "v3", auth }),
    store: createDrizzleActionStore(getDb()),
    getLlm: () => {
      llm ??= getProviderForUser(userId);
      return llm;
    },
  };
}

// ---------------------------------------------------------------------------
// Approve / reject / undo (v2 when linked to a workflow run, else v1)
// ---------------------------------------------------------------------------

async function hasWorkflowRun(actionLogId: string): Promise<boolean> {
  const log = await getWorkflowStore().getActionLog(actionLogId);
  return Boolean(log?.workflowRunId);
}

function v2ApprovalResult(
  actionLogId: string,
  result: WorkflowRunResult,
): ApproveResult {
  const step: StepRunRecord | undefined =
    result.steps.find((candidate) => candidate.actionLogId === actionLogId) ??
    [...result.steps].reverse().find((candidate) => candidate.actionLogId);

  if (result.status === "failed") {
    const failed =
      result.steps.find(
        (candidate) =>
          candidate.status === "failed" &&
          candidate.actionLogId === actionLogId,
      ) ?? result.steps.find((candidate) => candidate.status === "failed");
    return {
      actionLogId,
      status: "failed",
      summary: failed?.summary ?? "approved action failed",
      error: failed?.error ?? "Workflow run failed",
    };
  }

  return {
    actionLogId,
    status: "done",
    summary: step?.summary ?? "approved action completed",
  };
}

export async function approveForUser(
  userId: string,
  actionLogId: string,
): Promise<ApproveResult> {
  if (await hasWorkflowRun(actionLogId)) {
    const result = await resumeApproval(actionLogId, userId, "approved");
    return v2ApprovalResult(actionLogId, result);
  }

  const services = await getUserServices(userId);
  return approveAction(actionLogId, userId, {
    store: services.store,
    gmail: services.gmail,
    calendar: services.calendar,
    // Resolved lazily, only for actions that actually need it.
    resolveLlm: services.getLlm,
  });
}

export async function rejectForUser(
  userId: string,
  actionLogId: string,
): Promise<RejectResult> {
  if (await hasWorkflowRun(actionLogId)) {
    await resumeApproval(actionLogId, userId, "rejected");
    return { actionLogId, status: "undone" };
  }

  const services = await getUserServices(userId);
  return rejectAction(actionLogId, userId, {
    store: services.store,
    gmail: services.gmail,
  });
}

export async function undoForUser(
  userId: string,
  actionLogId: string,
): Promise<UndoResult> {
  if (await hasWorkflowRun(actionLogId)) {
    return undoStep(actionLogId, userId, getWorkflowRunnerDeps());
  }

  const services = await getUserServices(userId);
  return undoAction(actionLogId, userId, {
    store: services.store,
    gmail: services.gmail,
    calendar: services.calendar,
  });
}

// ---------------------------------------------------------------------------
// Compile + dry run (implemented by the pipeline worker; signatures are fixed)
// ---------------------------------------------------------------------------

export type CompileForUserResult =
  | {
      ok: true;
      name: string;
      /** v2 workflow document (stored in `automations.compiled_rule`). */
      workflow: Workflow;
      /**
       * @deprecated The current UI's preview/dry-run flow passes `rule` back to
       * `dryRunForUser`; it accepts v2 workflows, so this is the same document
       * as `workflow`. The next UI change should read `workflow` directly.
       */
      rule: Workflow;
      description: string;
      warnings: string[];
    }
  | { ok: false; error: string; needsInfo?: boolean };

/** English → validated v2 workflow, using the user's LLM provider (or free pool). */
export async function compileForUser(
  userId: string,
  text: string,
): Promise<CompileForUserResult> {
  const llm = await getProviderForUser(userId);
  const registry = getRegistry();
  const timeZone = await resolveUserTimeZone(userId);
  const result = await compileWorkflow(text, llm, registry.listIntegrations(), {
    timeZone,
  });

  if (!result.ok) {
    return result.kind === "needs_info"
      ? { ok: false, error: result.message, needsInfo: true }
      : { ok: false, error: result.message };
  }

  const workflow = withDefaultScheduleTimeZone(result.workflow, timeZone);
  return {
    ok: true,
    name: result.name,
    workflow,
    rule: workflow,
    description: describeWorkflow(workflow, registry),
    warnings: result.warnings,
  };
}

/** Fallback when the user's Google Calendar time zone can't be read. */
export const FALLBACK_TIME_ZONE = "Asia/Kolkata";

/** The user's Google Calendar time zone, else FALLBACK_TIME_ZONE. Never throws. */
export async function resolveUserTimeZone(userId: string): Promise<string> {
  try {
    const auth = await getGoogleClientForUser(userId);
    const calendar = google.calendar({ version: "v3", auth });
    const tz = await getPrimaryTimeZone(calendar);
    return tz && tz !== "UTC" ? tz : FALLBACK_TIME_ZONE;
  } catch {
    return FALLBACK_TIME_ZONE;
  }
}

/**
 * Schedule triggers default to UTC in their schema; a user saying "every day at
 * 8am" means their local 8am. Fill in the user's zone when the compiler didn't.
 */
export function withDefaultScheduleTimeZone(
  workflow: Workflow,
  timeZone: string,
): Workflow {
  if (!workflow.trigger.type.startsWith("schedule.")) return workflow;
  const config = workflow.trigger.config ?? {};
  if (typeof config.timeZone === "string" && config.timeZone.length > 0) {
    return workflow;
  }
  return {
    ...workflow,
    trigger: { ...workflow.trigger, config: { ...config, timeZone } },
  };
}

export type DryRunMatch = {
  gmailId: string;
  from: string;
  subject: string;
  receivedAt: string; // ISO
  reasons: string[];
  actions: string[]; // human-readable, e.g. "star the email"
};

export type DryRunResult = {
  scanned: number;
  matches: DryRunMatch[];
  /** Emails that could not be evaluated (fetch or LLM quota/errors). */
  skipped: number;
  /** Set when the trigger cannot be sampled (e.g. a calendar change trigger). */
  message?: string;
};

export const DRY_RUN_DEFAULT_LIMIT = 25;
export const DRY_RUN_MAX_LIMIT = 100;

function clampLimit(limit: number | undefined): number {
  if (!Number.isFinite(limit)) return DRY_RUN_DEFAULT_LIMIT;
  const whole = Math.trunc(limit as number);
  return Math.min(Math.max(whole, 1), DRY_RUN_MAX_LIMIT);
}

function isLlmError(error: unknown): boolean {
  return (
    error instanceof LLMRateLimitError || error instanceof LLMProviderError
  );
}

export type DryRunDeps = {
  gmail: gmail_v1.Gmail;
  llm: LLMProvider;
  limit: number;
  /** Optional cache adapter (tests pass a pass-through; production uses llm_cache). */
  cache?: AnswerCache;
};

/**
 * Core dry run over an already-built Gmail client + LLM provider. Exported so
 * it can be tested without a database or network; `dryRunForUser` wires it up.
 */
export async function runDryRun(
  userId: string,
  rule: CompiledRule,
  deps: DryRunDeps,
): Promise<DryRunResult> {
  const limit = clampLimit(deps.limit);
  const messageIds = await listRecentMessageIds(deps.gmail, limit);
  const labelIndex = await fetchLabelIndex(deps.gmail);
  const answer = createCachedSemanticAnswerer(userId, deps.llm, deps.cache);

  const matches: DryRunMatch[] = [];
  let skipped = 0;

  // Sequential on purpose: free-tier LLM quotas are per minute.
  for (const gmailId of messageIds) {
    let email: EmailFacts;
    try {
      email = await getMessage(deps.gmail, gmailId);
    } catch {
      skipped += 1;
      continue;
    }

    try {
      const [evaluation] = await evaluateRules(
        [{ id: "dry-run", rule }],
        withLabelNames(email, labelIndex),
        answer,
      );
      if (!evaluation?.matched) continue;

      matches.push({
        gmailId: email.gmailId || gmailId,
        from: email.from || email.fromAddress,
        subject: email.subject,
        receivedAt: email.receivedAt.toISOString(),
        reasons: evaluation.reasons,
        // Dry runs describe actions; they never execute them.
        actions: rule.actions.map(describeAction),
      });
    } catch (error) {
      // A semantic check that could not run must not abort the whole dry run.
      if (isLlmError(error)) {
        skipped += 1;
        continue;
      }
      throw error;
    }
  }

  return { scanned: messageIds.length, matches, skipped };
}

// ---------------------------------------------------------------------------
// v2 dry run
// ---------------------------------------------------------------------------

export type WorkflowDryRunDeps = {
  registry: WorkflowRegistry;
  createContext?: StepContextFactory;
  /** Only here so a test can observe attempted writes; dry runs never use it. */
  store?: WorkflowStore;
  clock?: () => Date;
};

function stringValue(output: JsonObject, key: string): string | null {
  const value = output[key] as Json | undefined;
  return typeof value === "string" ? value : null;
}

function toDryRunMatch(
  event: TriggerEvent,
  output: JsonObject,
  result: WorkflowRunResult,
  registry: WorkflowRegistry,
): DryRunMatch {
  const gmailIdRef = event.ref.gmailId;
  const gmailId =
    stringValue(output, "gmailId") ??
    (typeof gmailIdRef === "string" ? gmailIdRef : null) ??
    event.eventId;

  const reasons = result.steps
    .filter((step) => step.status === "done" && step.type !== "filter")
    .map((step) => step.summary);

  const actions = result.steps
    .filter((step) => {
      if (step.status !== "suggested") return false;
      try {
        return registry.getAction(step.type).sideEffect;
      } catch {
        return false;
      }
    })
    .map((step) => step.summary);

  return {
    gmailId,
    from: stringValue(output, "from") ?? stringValue(output, "fromAddress") ?? "",
    subject: stringValue(output, "subject") ?? stringValue(output, "title") ?? "",
    receivedAt: stringValue(output, "receivedAt") ?? event.occurredAt,
    reasons: reasons.length > 0 ? reasons : ["matched"],
    actions,
  };
}

/**
 * Dry-run a v2 workflow over the trigger's own sample events. Nothing is
 * persisted and side-effect steps are only marked `suggested`; runs stopped by
 * a filter/precondition are excluded from the matches.
 *
 * Exported so tests can inject a fake registry/context and avoid Gmail.
 */
export async function runWorkflowDryRun(
  userId: string,
  workflow: Workflow,
  opts: { limit?: number } & Partial<WorkflowDryRunDeps> = {},
): Promise<DryRunResult> {
  const registry = opts.registry ?? getRegistry();
  const createContext = opts.createContext ?? createStepContextFactory();
  const limit = clampLimit(opts.limit);
  const store = opts.store ?? createInactiveWorkflowStore();

  let trigger;
  try {
    trigger = registry.getTrigger(workflow.trigger.type);
  } catch {
    return {
      scanned: 0,
      matches: [],
      skipped: 0,
      message: `This trigger ("${workflow.trigger.type}") is not available.`,
    };
  }

  if (!trigger.sample) {
    return {
      scanned: 0,
      matches: [],
      skipped: 0,
      message: "This trigger can't be tested on past data.",
    };
  }

  const ctx = createContext({
    userId,
    automationId: null,
    eventId: "dry-run",
    dryRun: true,
  });
  const samples = await trigger.sample(ctx, limit);
  const prepared = prepareWorkflowForRun(workflow);

  const matches: DryRunMatch[] = [];
  let skipped = 0;

  for (const event of samples) {
    try {
      const output = (await trigger.hydrate(event, ctx)) as JsonObject;
      const result = await runWorkflow(
        {
          workflow: prepared,
          event,
          automation: { id: "dry-run", version: 2, mode: "auto" },
          dryRun: true,
        },
        {
          registry,
          store,
          createContext,
          clock: opts.clock,
        },
      );

      if (result.status === "stopped") continue;
      matches.push(toDryRunMatch(event, output, result, registry));
    } catch (error) {
      if (isLlmError(error)) {
        skipped += 1;
        continue;
      }
      throw error;
    }
  }

  return { scanned: samples.length, matches, skipped };
}

/**
 * Evaluate an automation against sample events. Accepts a v2 workflow (preferred)
 * or a v1 compiled rule (old callers). Never executes actions.
 */
export async function dryRunForUser(
  userId: string,
  workflowOrRule: Workflow | CompiledRule,
  opts: { limit?: number } = {},
): Promise<DryRunResult> {
  if (isWorkflowDocument(workflowOrRule)) {
    return runWorkflowDryRun(userId, workflowOrRule, { limit: opts.limit });
  }

  const services = await getUserServices(userId);
  const llm = await services.getLlm();
  return runDryRun(userId, workflowOrRule, {
    gmail: services.gmail,
    llm,
    limit: opts.limit ?? DRY_RUN_DEFAULT_LIMIT,
  });
}
