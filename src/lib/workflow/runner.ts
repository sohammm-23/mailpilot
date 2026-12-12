/**
 * v2 workflow runner.
 *
 * Trust modes only affect side-effect steps:
 * - `suggest` — log a `suggested` row and continue;
 * - `approve` — pause before the first side-effect step (`waiting_approval`);
 * - `auto` — execute with an idempotency key so retries never double-run.
 *
 * Non-side-effect steps always run (including during a dry run). A dry run is
 * entirely in memory: no `workflow_runs`/`action_log`/`approvals` writes and no
 * side-effect execution.
 *
 * LLM rate-limit/provider errors are rethrown after persisting `next_step` at
 * the failing step, so pg-boss can retry and continue where the run stopped.
 */
import { exfiltrationViolations } from "@/lib/workflow/exfil-guard";
import { literalOnlyViolations } from "@/lib/workflow/literal-guard";
import { createHash } from "node:crypto";

import { evaluateFilter, filterInputSchema } from "@/lib/integrations/core";
import { sanitizeError } from "@/lib/actions/sanitize";
import { LLMProviderError, LLMRateLimitError } from "@/lib/llm/types";
import { evaluateConditions } from "@/lib/workflow/conditions";
import { resolveTemplates } from "@/lib/workflow/template";
import type { WorkflowRegistry } from "@/lib/workflow/registry";
import type {
  WorkflowActionLogRecord,
  WorkflowRunRecord,
  StoredWorkflowRunStatus as StoredRunStatus,
  WorkflowStore,
} from "@/lib/workflow/store";
import type {
  ActionDef,
  JsonObject,
  RunMode,
  StepContext,
  StepRunRecord,
  TriggerEvent,
  Workflow,
  WorkflowRunResult,
  WorkflowStep,
} from "@/lib/workflow/types";

const RUN_EXPIRY_MS = 30 * 24 * 60 * 60 * 1000;

export type WorkflowContextParams = {
  userId: string;
  automationId: string | null;
  eventId: string;
  dryRun: boolean;
  now: () => Date;
};

export type WorkflowRunnerDeps = {
  registry: WorkflowRegistry;
  store: WorkflowStore;
  /** Build the per-run `StepContext` (LLM, authenticated clients, clock). */
  createContext(params: WorkflowContextParams): StepContext;
  clock?: () => Date;
};

export type RunWorkflowParams = {
  workflow: Workflow;
  event: TriggerEvent;
  automation: { id: string; version: number; mode: RunMode };
  dryRun?: boolean;
  resume?: { runId: string };
};

export type ResumeAfterApprovalDeps = WorkflowRunnerDeps & {
  /** Load the workflow document for a paused run (latest or pinned version). */
  loadWorkflow(run: WorkflowRunRecord): Promise<Workflow>;
};

export type WorkflowApprovalDecision = "approved" | "rejected";

type RunState = {
  id: string | null;
  userId: string;
  automationId: string;
  eventId: string;
  mode: RunMode;
  status: StoredRunStatus;
  nextStep: number;
  stepOutputs: Record<string, JsonObject | null>;
  steps: StepRunRecord[];
  error: string | null;
  dryRun: boolean;
  expiresAt: Date;
};

/** Idempotency key for one side-effect step: sha256(user:automation:event:step). */
export function buildStepIdempotencyKey(
  userId: string,
  automationId: string,
  eventId: string,
  stepId: string,
): string {
  return createHash("sha256")
    .update(`${userId}:${automationId}:${eventId}:${stepId}`)
    .digest("hex");
}

function isLlmError(error: unknown): boolean {
  return (
    error instanceof LLMRateLimitError || error instanceof LLMProviderError
  );
}

function isTerminal(status: StoredRunStatus): boolean {
  return status === "completed" || status === "stopped" || status === "failed";
}

function toResult(
  status: StoredRunStatus,
  steps: StepRunRecord[],
): WorkflowRunResult {
  if (status === "running") {
    // `running` is not a terminal result; callers only ask for terminal runs.
    return { status: "failed", steps };
  }
  return { status, steps };
}

function fromRun(run: WorkflowRunRecord, expiresAt: Date): RunState {
  return {
    id: run.id,
    userId: run.userId,
    automationId: run.automationId,
    eventId: run.eventId,
    mode: run.mode,
    status: run.status,
    nextStep: run.nextStep,
    stepOutputs: { ...run.stepOutputs },
    steps: [...run.steps],
    error: run.error,
    dryRun: false,
    expiresAt,
  };
}

async function persistState(
  state: RunState,
  store: WorkflowStore,
): Promise<void> {
  if (state.dryRun || state.id === null) return;
  await store.updateRun(state.id, {
    status: state.status,
    nextStep: state.nextStep,
    stepOutputs: state.stepOutputs,
    steps: state.steps,
    error: state.error,
    expiresAt: state.expiresAt,
  });
}

function failStep(
  state: RunState,
  step: WorkflowStep,
  index: number,
  message: string,
  store: WorkflowStore,
  options: { replace?: boolean } = {},
): Promise<WorkflowRunResult> {
  const safe = sanitizeError(message);
  const record: StepRunRecord = {
    stepId: step.id,
    type: step.type,
    status: "failed",
    summary: `${step.type} failed`,
    output: null,
    error: safe,
  };
  state.steps = options.replace
    ? replaceStepRecord(state.steps, step.id, record)
    : [...state.steps, record];
  state.status = "failed";
  state.error = safe;
  state.nextStep = index;
  return persistState(state, store).then(() => ({
    status: "failed" as const,
    steps: state.steps,
  }));
}

/** Replace a paused step's record (used when an approval completes/rejects). */
function replaceStepRecord(
  steps: StepRunRecord[],
  stepId: string,
  record: StepRunRecord,
): StepRunRecord[] {
  const index = steps.findIndex((step) => step.stepId === stepId);
  if (index === -1) return [...steps, record];
  const next = [...steps];
  next[index] = record;
  return next;
}

function reasonFor(step: WorkflowStep, title: string): string {
  return `${step.id}: ${title}`;
}

/**
 * Params persisted on `action_log`. Actions that handle sensitive input (mail
 * bodies) can return metadata only via `logParams`.
 */
function actionLogParams(action: ActionDef, input: JsonObject): JsonObject {
  return action.logParams ? action.logParams(input) : input;
}

/** Context for one side-effect step: its log id + the workflow's trigger type. */
function sideEffectContext(
  ctx: StepContext,
  triggerType: string,
  actionLogId: string,
): StepContext {
  return { ...ctx, triggerType, actionLogId };
}

function actionLogEntry(
  state: RunState,
  step: WorkflowStep,
  actionType: string,
  status: WorkflowActionLogRecord["status"],
  params: JsonObject,
  title: string,
): Parameters<WorkflowStore["insertActionLogIfNew"]>[0] {
  return {
    userId: state.userId,
    automationId: state.automationId,
    workflowRunId: state.id,
    stepId: step.id,
    action: actionType,
    params,
    reason: reasonFor(step, title),
    status,
    undoPayload: null,
    idempotencyKey: buildStepIdempotencyKey(
      state.userId,
      state.automationId,
      state.eventId,
      step.id,
    ),
    error: null,
  };
}

type ExecuteStepsArgs = {
  state: RunState;
  workflow: Workflow;
  triggerOutput: JsonObject;
  ctx: StepContext;
  deps: WorkflowRunnerDeps;
};

/** Run from `state.nextStep` to the end, a pause, a stop or a failure. */
async function executeSteps({
  state,
  workflow,
  triggerOutput,
  ctx,
  deps,
}: ExecuteStepsArgs): Promise<WorkflowRunResult> {
  const { store, registry } = deps;

  for (let index = state.nextStep; index < workflow.steps.length; index += 1) {
    const step = workflow.steps[index];

    let action;
    try {
      action = registry.getAction(step.type);
    } catch (error) {
      return failStep(state, step, index, sanitizeError(error), store);
    }

    const scope = { trigger: triggerOutput, steps: state.stepOutputs };

    // `when` is a guard: skip this step, not the workflow.
    if (step.when && step.when.length > 0) {
      const evaluation = evaluateConditions(step.when, scope, "all");
      if (!evaluation.pass) {
        state.steps.push({
          stepId: step.id,
          type: step.type,
          status: "skipped",
          summary: `skipped: ${evaluation.reasons.join("; ")}`,
          output: null,
        });
        state.nextStep = index + 1;
        await persistState(state, store);
        continue;
      }
    }

    // `filter` is special-cased: its conditions contain templates in `left`,
    // so they must be evaluated with the scope before `execute({ passed })`.
    if (step.type === "filter") {
      const parsed = filterInputSchema.safeParse(step.input);
      if (!parsed.success) {
        return failStep(
          state,
          step,
          index,
          `invalid filter input: ${parsed.error.message}`,
          store,
        );
      }

      const evaluation = evaluateFilter(parsed.data, scope);
      const result = await action.execute({ passed: evaluation.pass }, ctx);
      const output = result.output;
      // Technical condition traces ("{{s1.answer}} is_true → fail") stay out
      // of the user-facing summary; the plain result is what people read.
      const reasons = "";
      void evaluation.reasons;

      state.stepOutputs[step.id] = output;
      state.steps.push({
        stepId: step.id,
        type: step.type,
        status: evaluation.pass ? "done" : "stopped",
        summary: `${result.summary}${reasons}`,
        output,
      });
      state.nextStep = index + 1;

      if (!evaluation.pass) {
        state.status = "stopped";
        await persistState(state, store);
        return { status: "stopped", steps: state.steps };
      }

      await persistState(state, store);
      continue;
    }

    const literalErrors = literalOnlyViolations(step.id, step.input, action);
    if (literalErrors.length > 0) {
      return failStep(state, step, index, literalErrors.join(" "), store);
    }
    const resolved = resolveTemplates(step.input, scope);
    const parsedInput = action.inputSchema.safeParse(resolved);
    if (!parsedInput.success) {
      return failStep(
        state,
        step,
        index,
        `invalid input for ${step.type}: ${parsedInput.error.message}`,
        store,
      );
    }
    const input = parsedInput.data;

    // Non-side-effect steps run for real, including during a dry run.
    if (!action.sideEffect) {
      try {
        const result = await action.execute(input, ctx);
        state.stepOutputs[step.id] = result.output;
        state.steps.push({
          stepId: step.id,
          type: step.type,
          status: "done",
          summary: result.summary,
          output: result.output,
        });
        state.nextStep = index + 1;
        await persistState(state, store);
        continue;
      } catch (error) {
        if (isLlmError(error)) {
          state.nextStep = index;
          await persistState(state, store);
          throw error;
        }
        return failStep(
          state,
          step,
          index,
          sanitizeError(error),
          store,
        );
      }
    }

    // ---- side-effect step -------------------------------------------------

    if (state.dryRun) {
      state.steps.push({
        stepId: step.id,
        type: step.type,
        status: "suggested",
        summary: `would run ${action.title}`,
        output: null,
      });
      state.stepOutputs[step.id] = null;
      state.nextStep = index + 1;
      continue; // no persistence during dry runs
    }

    if (state.mode === "suggest") {
      const { log } = await store.insertActionLogIfNew(
        actionLogEntry(state, step, action.type, "suggested", actionLogParams(action, input), action.title),
      );
      state.steps.push({
        stepId: step.id,
        type: step.type,
        status: "suggested",
        summary: `suggested: ${action.title}`,
        output: null,
        actionLogId: log.id,
      });
      state.stepOutputs[step.id] = null;
      state.nextStep = index + 1;
      await persistState(state, store);
      continue;
    }

    if (state.mode === "approve") {
      const { log } = await store.insertActionLogIfNew(
        actionLogEntry(state, step, action.type, "pending", actionLogParams(action, input), action.title),
      );

      if (log.status === "done" || log.status === "undone") {
        state.steps.push({
          stepId: step.id,
          type: step.type,
          status: "done",
          summary: "already executed",
          output: null,
          actionLogId: log.id,
        });
        state.stepOutputs[step.id] = null;
        state.nextStep = index + 1;
        await persistState(state, store);
        continue;
      }

      if (log.status === "failed") {
        const message = log.error ?? "previous attempt failed";
        state.steps.push({
          stepId: step.id,
          type: step.type,
          status: "failed",
          summary: `${action.title} failed`,
          output: null,
          error: message,
          actionLogId: log.id,
        });
        state.status = "failed";
        state.error = message;
        state.nextStep = index;
        await persistState(state, store);
        return { status: "failed", steps: state.steps };
      }

      if (log.status === "suggested") {
        state.steps.push({
          stepId: step.id,
          type: step.type,
          status: "suggested",
          summary: `suggested: ${action.title}`,
          output: null,
          actionLogId: log.id,
        });
        state.stepOutputs[step.id] = null;
        state.nextStep = index + 1;
        await persistState(state, store);
        continue;
      }

      if (!(await store.getApprovalForActionLog(log.id))) {
        await store.insertApproval({ actionLogId: log.id, channel: "web" });
      }

      state.steps.push({
        stepId: step.id,
        type: step.type,
        status: "waiting_approval",
        summary: `waiting for approval to ${action.title.toLowerCase()}`,
        output: null,
        actionLogId: log.id,
      });
      state.stepOutputs[step.id] = null;
      state.status = "waiting_approval";
      state.nextStep = index;
      await persistState(state, store);

      return { status: "waiting_approval", steps: state.steps };
    }

    // ---- mode === "auto" --------------------------------------------------

    const { log, created } = await store.insertActionLogIfNew(
      actionLogEntry(state, step, action.type, "pending", actionLogParams(action, input), action.title),
    );

    if (!created) {
      if (log.status === "done" || log.status === "undone") {
        state.steps.push({
          stepId: step.id,
          type: step.type,
          status: "done",
          summary: "already executed",
          output: null,
          actionLogId: log.id,
        });
        state.stepOutputs[step.id] = null;
        state.nextStep = index + 1;
        await persistState(state, store);
        continue;
      }

      if (log.status === "failed") {
        const message = log.error ?? "previous attempt failed";
        state.steps.push({
          stepId: step.id,
          type: step.type,
          status: "failed",
          summary: `${action.title} failed`,
          output: null,
          error: message,
          actionLogId: log.id,
        });
        state.status = "failed";
        state.error = message;
        state.nextStep = index;
        await persistState(state, store);
        return { status: "failed", steps: state.steps };
      }

      if (log.status === "suggested") {
        state.steps.push({
          stepId: step.id,
          type: step.type,
          status: "suggested",
          summary: `suggested: ${action.title}`,
          output: null,
          actionLogId: log.id,
        });
        state.stepOutputs[step.id] = null;
        state.nextStep = index + 1;
        await persistState(state, store);
        continue;
      }
    }

    try {
      const result = await action.execute(
        input,
        sideEffectContext(ctx, workflow.trigger.type, log.id),
      );
      await store.updateActionLog(log.id, {
        status: "done",
        undoPayload: result.undoPayload ?? null,
        error: null,
        reason: reasonFor(step, result.summary),
      });
      state.stepOutputs[step.id] = result.output;
      state.steps.push({
        stepId: step.id,
        type: step.type,
        status: "done",
        summary: result.summary,
        output: result.output,
        actionLogId: log.id,
      });
      state.nextStep = index + 1;
      await persistState(state, store);
      continue;
    } catch (error) {
      if (isLlmError(error)) {
        // Leave the log "pending" so a retry executes it again.
        state.nextStep = index;
        await persistState(state, store);
        throw error;
      }

      const message = sanitizeError(error);
      await store.updateActionLog(log.id, { status: "failed", error: message });
      state.steps.push({
        stepId: step.id,
        type: step.type,
        status: "failed",
        summary: `${action.title} failed`,
        output: null,
        error: message,
        actionLogId: log.id,
      });
      state.stepOutputs[step.id] = null;
      state.status = "failed";
      state.error = message;
      state.nextStep = index;
      await persistState(state, store);
      return { status: "failed", steps: state.steps };
    }
  }

  state.status = "completed";
  state.nextStep = workflow.steps.length;
  await persistState(state, store);
  return { status: "completed", steps: state.steps };
}

/**
 * Start or continue a workflow run for one trigger event.
 *
 * Creating the run and hydrating the trigger are safe to repeat: an existing
 * terminal run is returned as-is, and an existing `running` run continues from
 * `next_step` (used when pg-boss retries after a provider outage).
 */
export async function runWorkflow(
  params: RunWorkflowParams,
  deps: WorkflowRunnerDeps,
): Promise<WorkflowRunResult> {
  const clock = deps.clock ?? (() => new Date());
  const dryRun = params.dryRun === true;
  const expiresAt = new Date(clock().getTime() + RUN_EXPIRY_MS);

  // Refuse workflows that could leak private data to a sender-chosen
  // recipient, even if they were stored before this rule existed.
  const exfil = exfiltrationViolations(params.workflow);
  if (exfil.length > 0) {
    return {
      status: "failed",
      steps: [
        {
          stepId: "guard",
          type: "core.exfiltration_guard",
          status: "failed",
          summary: "Blocked for privacy",
          output: null,
          error: exfil.join(" "),
        },
      ],
    };
  }

  let state: RunState;

  if (dryRun) {
    state = {
      id: null,
      userId: params.event.userId,
      automationId: params.automation.id,
      eventId: params.event.eventId,
      mode: params.automation.mode,
      status: "running",
      nextStep: 0,
      stepOutputs: {},
      steps: [],
      error: null,
      dryRun: true,
      expiresAt,
    };
  } else if (params.resume) {
    const run = await deps.store.getRun(params.resume.runId);
    if (!run) {
      throw new Error(`Workflow run "${params.resume.runId}" was not found`);
    }
    if (run.userId !== params.event.userId) {
      throw new Error("Workflow run belongs to another user");
    }
    if (run.eventId !== params.event.eventId) {
      throw new Error("Workflow run belongs to another event");
    }
    if (run.automationId !== params.automation.id) {
      throw new Error("Workflow run belongs to another automation");
    }
    if (isTerminal(run.status)) return toResult(run.status, run.steps);
    if (run.status === "waiting_approval") {
      return toResult("waiting_approval", run.steps);
    }
    state = fromRun(run, expiresAt);
  } else {
    const { run, created } = await deps.store.createRunIfNew({
      userId: params.event.userId,
      automationId: params.automation.id,
      automationVersion: params.automation.version,
      triggerType: params.workflow.trigger.type,
      eventId: params.event.eventId,
      event: params.event,
      mode: params.automation.mode,
      expiresAt,
    });

    if (!created) {
      if (isTerminal(run.status)) return toResult(run.status, run.steps);
      if (run.status === "waiting_approval") {
        return toResult("waiting_approval", run.steps);
      }
    }

    state = fromRun(run, expiresAt);
  }

  const trigger = deps.registry.getTrigger(params.workflow.trigger.type);
  const ctx = deps.createContext({
    userId: params.event.userId,
    automationId: params.automation.id,
    eventId: params.event.eventId,
    dryRun,
    now: clock,
  });

  // Always re-hydrate; the hydrated output is never persisted.
  const triggerOutput = await trigger.hydrate(params.event, ctx);

  return executeSteps({
    state,
    workflow: params.workflow,
    triggerOutput,
    ctx,
    deps,
  });
}

/**
 * Resume a run paused before a side-effect step.
 *
 * Approved: execute that step, then continue in the run's mode. In `approve`
 * mode further side-effect steps pause again (new approval each).
 * Rejected: the step fails with "rejected by user" and the run stops.
 */
export async function resumeAfterApproval(
  actionLogId: string,
  decision: WorkflowApprovalDecision,
  deps: ResumeAfterApprovalDeps,
): Promise<WorkflowRunResult> {
  const clock = deps.clock ?? (() => new Date());
  const expiresAt = new Date(clock().getTime() + RUN_EXPIRY_MS);

  const log = await deps.store.getActionLog(actionLogId);
  if (!log) {
    throw new Error(`Action log "${actionLogId}" was not found`);
  }
  if (!log.workflowRunId) {
    throw new Error("Only workflow v2 action logs can be resumed");
  }

  const run = await deps.store.getRun(log.workflowRunId);
  if (!run) {
    throw new Error(`Workflow run "${log.workflowRunId}" was not found`);
  }

  // Idempotent: a terminal run (e.g. already approved) is returned unchanged.
  if (isTerminal(run.status)) return toResult(run.status, run.steps);

  const approval = await deps.store.getApprovalForActionLog(actionLogId);
  if (!approval) {
    throw new Error(`Approval for action log "${actionLogId}" was not found`);
  }
  if (approval.decision && approval.decision !== decision) {
    throw new Error(`Approval was already decided as "${approval.decision}"`);
  }
  if (!approval.decision) {
    await deps.store.updateApproval(approval.id, {
      decision,
      decidedAt: clock(),
    });
  }

  if (decision === "rejected") {
    const message = "rejected by user";
    await deps.store.updateActionLog(log.id, {
      status: "failed",
      error: message,
    });

    const steps = replaceStepRecord(run.steps, log.stepId ?? "", {
      stepId: log.stepId ?? "",
      type: log.action,
      status: "failed",
      summary: "rejected by user",
      output: null,
      error: message,
      actionLogId: log.id,
    });

    await deps.store.updateRun(run.id, {
      status: "stopped",
      nextStep: run.nextStep,
      steps,
      error: null,
      expiresAt,
    });
    return { status: "stopped", steps };
  }

  const workflow = await deps.loadWorkflow(run);
  let index = run.nextStep;
  if (workflow.steps[index]?.id !== log.stepId) {
    index = workflow.steps.findIndex((step) => step.id === log.stepId);
  }
  const step = workflow.steps[index];
  if (!step) {
    throw new Error(`Step "${log.stepId}" was not found in the workflow`);
  }

  const action = deps.registry.getAction(step.type);
  const ctx = deps.createContext({
    userId: run.userId,
    automationId: run.automationId,
    eventId: run.eventId,
    dryRun: false,
    now: clock,
  });

  const trigger = deps.registry.getTrigger(run.triggerType);
  const triggerOutput = await trigger.hydrate(run.event, ctx);

  const state = fromRun(run, expiresAt);
  state.status = "running";
  state.nextStep = index + 1;

  // Reuse the already-inserted log unless a previous resume finished it.
  if (log.status === "done" || log.status === "undone") {
    state.steps = replaceStepRecord(state.steps, step.id, {
      stepId: step.id,
      type: step.type,
      status: "done",
      summary: "already executed",
      output: null,
      actionLogId: log.id,
    });
    state.stepOutputs[step.id] = null;
    await persistState(state, deps.store);
  } else if (log.status === "failed") {
    const message = log.error ?? "previous attempt failed";
    state.steps = replaceStepRecord(state.steps, step.id, {
      stepId: step.id,
      type: step.type,
      status: "failed",
      summary: `${action.title} failed`,
      output: null,
      error: message,
      actionLogId: log.id,
    });
    state.status = "failed";
    state.error = message;
    state.nextStep = index;
    await persistState(state, deps.store);
    return { status: "failed", steps: state.steps };
  } else {
    const literalErrors = literalOnlyViolations(step.id, step.input, action);
    const resolved = resolveTemplates(step.input, {
      trigger: triggerOutput,
      steps: state.stepOutputs,
    });
    const parsedInput =
      literalErrors.length > 0
        ? ({ success: false, error: { message: literalErrors.join(" ") } } as const)
        : action.inputSchema.safeParse(resolved);
    if (!parsedInput.success) {
      const message =
        literalErrors.length > 0
          ? literalErrors.join(" ")
          : `invalid input for ${step.type}: ${parsedInput.error.message}`;
      await deps.store.updateActionLog(log.id, {
        status: "failed",
        error: sanitizeError(message),
      });
      return failStep(state, step, index, message, deps.store, { replace: true });
    }

    try {
      const result = await action.execute(
        parsedInput.data,
        sideEffectContext(ctx, workflow.trigger.type, log.id),
      );
      await deps.store.updateActionLog(log.id, {
        status: "done",
        undoPayload: result.undoPayload ?? null,
        error: null,
        reason: reasonFor(step, result.summary),
      });
      state.stepOutputs[step.id] = result.output;
      state.steps = replaceStepRecord(state.steps, step.id, {
        stepId: step.id,
        type: step.type,
        status: "done",
        summary: result.summary,
        output: result.output,
        actionLogId: log.id,
      });
      await persistState(state, deps.store);
    } catch (error) {
      if (isLlmError(error)) {
        // Keep the log pending and the run resumable at this step.
        state.nextStep = index;
        await persistState(state, deps.store);
        throw error;
      }

      const message = sanitizeError(error);
      await deps.store.updateActionLog(log.id, {
        status: "failed",
        error: message,
      });
      return failStep(state, step, index, message, deps.store, { replace: true });
    }
  }

  return executeSteps({
    state,
    workflow,
    triggerOutput,
    ctx,
    deps,
  });
}
