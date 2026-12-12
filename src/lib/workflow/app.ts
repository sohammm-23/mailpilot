/**
 * App-level glue for the v2 workflow engine: one place that knows how to build
 * the registry, the database store and the run context, and how to run or
 * resume a workflow for a stored automation.
 *
 * Everything here is dependency-injectable so the worker jobs and the web
 * facade can be tested without Postgres, Gmail or an LLM.
 */
import { validateWorkflow } from "@/lib/workflow/compiler/validate";
import { eq } from "drizzle-orm";

import { ActionLogNotFoundError, ActionOwnershipError } from "@/lib/actions/types";
import { getDb, type Database } from "@/lib/db";
import { automations } from "@/lib/db/schema";
import { integrations } from "@/lib/integrations";
import { createStepContextFactory, type StepContextFactory } from "@/lib/workflow/context";
import { migrateV1Rule } from "@/lib/workflow/migrate-v1";
import { prepareWorkflowForRun } from "@/lib/workflow/preconditions";
import { createRegistry, type WorkflowRegistry } from "@/lib/workflow/registry";
import {
  resumeAfterApproval,
  runWorkflow,
  type WorkflowApprovalDecision,
} from "@/lib/workflow/runner";
import { workflowSchema } from "@/lib/workflow/compiler/schema";
import {
  createDrizzleWorkflowStore,
  type WorkflowRunRecord,
  type WorkflowStore,
} from "@/lib/workflow/store";
import type {
  RunMode,
  TriggerEvent,
  Workflow,
  WorkflowRunResult,
} from "@/lib/workflow/types";

// ---------------------------------------------------------------------------
// Singletons
// ---------------------------------------------------------------------------

let registrySingleton: WorkflowRegistry | null = null;

/** The process-wide integration registry (created once). */
export function getRegistry(): WorkflowRegistry {
  registrySingleton ??= createRegistry(integrations);
  return registrySingleton;
}

let storeSingleton: WorkflowStore | null = null;

/** The process-wide Drizzle-backed workflow store. */
export function getWorkflowStore(): WorkflowStore {
  storeSingleton ??= createDrizzleWorkflowStore(getDb());
  return storeSingleton;
}

export type WorkflowAppDeps = {
  registry?: WorkflowRegistry;
  store?: WorkflowStore;
  createContext?: StepContextFactory;
  clock?: () => Date;
  database?: Database;
};

type ResolvedAppDeps = {
  registry: WorkflowRegistry;
  store: WorkflowStore;
  createContext: StepContextFactory;
  clock?: () => Date;
  /** Resolved lazily so a plain run never touches the database. */
  database: () => Database;
};

function resolveDeps(deps: WorkflowAppDeps): ResolvedAppDeps {
  return {
    registry: deps.registry ?? getRegistry(),
    store: deps.store ?? getWorkflowStore(),
    createContext: deps.createContext ?? createStepContextFactory(),
    clock: deps.clock,
    database: () => deps.database ?? getDb(),
  };
}

/** Runner dependencies backed by the real integrations, store and context. */
export function getWorkflowRunnerDeps(): {
  registry: WorkflowRegistry;
  store: WorkflowStore;
  createContext: StepContextFactory;
} {
  return {
    registry: getRegistry(),
    store: getWorkflowStore(),
    createContext: createStepContextFactory(),
  };
}

// ---------------------------------------------------------------------------
// Parsing stored documents
// ---------------------------------------------------------------------------

/** True when `value` is a well-formed v2 workflow document. */
export function isWorkflowDocument(value: unknown): value is Workflow {
  return workflowSchema.safeParse(value).success;
}

/**
 * Parse a stored `automations.compiled_rule` as v2. If the document is still a
 * v1 rule (e.g. a row written before the migration), migrate it on the fly so
 * existing automations keep working.
 */
export function parseStoredWorkflow(value: unknown): Workflow {
  const parsed = workflowSchema.safeParse(value);
  if (parsed.success) return parsed.data;

  try {
    return migrateV1Rule(value);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Stored automation is neither a v2 workflow nor a valid v1 rule: ${message}`,
    );
  }
}

// ---------------------------------------------------------------------------
// Run + resume
// ---------------------------------------------------------------------------

export type AutomationForEvent = {
  id: string;
  userId: string;
  version: number;
  mode: RunMode;
  workflow: Workflow;
};

/**
 * Run one automation for one trigger event. The workflow is prepared with its
 * trigger-config preconditions (idempotent) before it reaches the runner.
 */
export async function runForEvent(
  automation: AutomationForEvent,
  event: TriggerEvent,
  deps: WorkflowAppDeps = {},
): Promise<WorkflowRunResult> {
  if (automation.userId !== event.userId) {
    throw new Error("Trigger event belongs to another user");
  }

  const resolved = resolveDeps(deps);
  return runWorkflow(
    {
      workflow: prepareWorkflowForRun(automation.workflow),
      event,
      automation: {
        id: automation.id,
        version: automation.version,
        mode: automation.mode,
      },
    },
    {
      registry: resolved.registry,
      store: resolved.store,
      createContext: resolved.createContext,
      clock: resolved.clock,
    },
  );
}

/**
 * Load the current workflow document for a paused run.
 *
 * A resume must not silently execute a different workflow than the one the user
 * approved, so a changed automation version (or a changed owner) fails loudly.
 */
export async function loadWorkflowForRun(
  run: WorkflowRunRecord,
  options: { database?: Database } = {},
): Promise<Workflow> {
  const database = options.database ?? getDb();
  const rows = await database
    .select({
      user_id: automations.user_id,
      version: automations.version,
      compiled_rule: automations.compiled_rule,
    })
    .from(automations)
    .where(eq(automations.id, run.automationId))
    .limit(1);

  const row = rows[0];
  if (!row) {
    throw new Error(
      `Automation "${run.automationId}" was not found for run "${run.id}"`,
    );
  }
  if (row.user_id !== run.userId) {
    throw new Error(
      `Automation "${run.automationId}" belongs to another user; refusing to resume run "${run.id}"`,
    );
  }
  if (row.version !== run.automationVersion) {
    throw new Error(
      `Automation "${run.automationId}" changed since run "${run.id}" started ` +
        `(version ${run.automationVersion} → ${row.version}); it cannot be resumed.`,
    );
  }

  return prepareWorkflowForRun(parseStoredWorkflow(row.compiled_rule));
}

/** Approve or reject a paused v2 step. Ownership is checked before resuming. */
export async function resumeApproval(
  actionLogId: string,
  userId: string,
  decision: WorkflowApprovalDecision,
  deps: WorkflowAppDeps = {},
): Promise<WorkflowRunResult> {
  const resolved = resolveDeps(deps);

  const log = await resolved.store.getActionLog(actionLogId);
  if (!log) throw new ActionLogNotFoundError(actionLogId);
  if (log.userId !== userId) throw new ActionOwnershipError();

  return resumeAfterApproval(actionLogId, decision, {
    registry: resolved.registry,
    store: resolved.store,
    createContext: resolved.createContext,
    clock: resolved.clock,
    loadWorkflow: (run) =>
      loadWorkflowForRun(run, { database: resolved.database() }),
  });
}

// ---------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------

/**
 * The `automations` columns derived from a v2 workflow. The UI worker should
 * merge this into insert/update values and bump `version` when editing.
 */
export function automationFieldsFromWorkflow(workflow: Workflow): {
  compiled_rule: Record<string, unknown>;
  trigger_type: string;
} {
  // Never trust a workflow from the client: re-run the full static validation
  // (types exist, refs valid, literal-only fields untouched) on the server.
  const validation = validateWorkflow(workflow, getRegistry().listIntegrations());
  if (!validation.ok) {
    throw new InvalidWorkflowError(validation.errors);
  }
  return {
    compiled_rule: workflow as unknown as Record<string, unknown>,
    trigger_type: workflow.trigger.type,
  };
}

/** Thrown when a workflow fails server-side validation on save. */
export class InvalidWorkflowError extends Error {
  constructor(readonly errors: string[]) {
    super(`This automation is invalid: ${errors.slice(0, 3).join(" ")}`);
    this.name = "InvalidWorkflowError";
  }
}
