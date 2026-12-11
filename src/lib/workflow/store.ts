/**
 * Persistence seam for the v2 workflow runner.
 *
 * Everything the runner needs from the database goes through `WorkflowStore`
 * so tests can use an in-memory fake. `createDrizzleWorkflowStore` wires the
 * real `workflow_runs`, `action_log` and `approvals` tables.
 */
import { and, eq } from "drizzle-orm";

import type { Database } from "@/lib/db";
import { actionLog, approvals, workflowRuns } from "@/lib/db/schema";
import type {
  JsonObject,
  RunMode,
  StepRunRecord,
  TriggerEvent,
} from "@/lib/workflow/types";

/** Mirrors the `workflow_run_status` enum including the non-terminal value. */
export type StoredWorkflowRunStatus = typeof workflowRuns.$inferSelect.status;

export type WorkflowActionStatus = typeof actionLog.$inferSelect.status;

export type ApprovalChannel = typeof approvals.$inferSelect.channel;
export type ApprovalDecision = NonNullable<
  typeof approvals.$inferSelect.decision
>;

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------

export type WorkflowRunRecord = {
  id: string;
  userId: string;
  automationId: string;
  automationVersion: number;
  triggerType: string;
  eventId: string;
  event: TriggerEvent;
  mode: RunMode;
  status: StoredWorkflowRunStatus;
  nextStep: number;
  stepOutputs: Record<string, JsonObject | null>;
  steps: StepRunRecord[];
  error: string | null;
  createdAt: Date;
  expiresAt: Date;
};

export type NewWorkflowRun = {
  userId: string;
  automationId: string;
  automationVersion: number;
  triggerType: string;
  eventId: string;
  event: TriggerEvent;
  mode: RunMode;
  status?: StoredWorkflowRunStatus;
  nextStep?: number;
  stepOutputs?: Record<string, JsonObject | null>;
  steps?: StepRunRecord[];
  error?: string | null;
  expiresAt: Date;
};

export type WorkflowRunPatch = {
  status?: StoredWorkflowRunStatus;
  nextStep?: number;
  stepOutputs?: Record<string, JsonObject | null>;
  steps?: StepRunRecord[];
  error?: string | null;
  expiresAt?: Date;
};

export type WorkflowActionLogRecord = {
  id: string;
  userId: string;
  automationId: string | null;
  gmailId: string | null;
  workflowRunId: string | null;
  stepId: string | null;
  action: string;
  params: JsonObject;
  reason: string;
  status: WorkflowActionStatus;
  undoPayload: JsonObject | null;
  idempotencyKey: string;
  error: string | null;
  createdAt: Date;
};

export type NewWorkflowActionLog = {
  userId: string;
  automationId: string | null;
  gmailId?: string | null;
  workflowRunId: string | null;
  stepId: string | null;
  action: string;
  params: JsonObject;
  reason: string;
  status: WorkflowActionStatus;
  undoPayload?: JsonObject | null;
  idempotencyKey: string;
  error?: string | null;
};

export type WorkflowActionLogPatch = {
  status?: WorkflowActionStatus;
  undoPayload?: JsonObject | null;
  error?: string | null;
  reason?: string;
};

export type WorkflowApprovalRecord = {
  id: string;
  actionLogId: string;
  channel: ApprovalChannel;
  decision: ApprovalDecision | null;
  decidedAt: Date | null;
};

// ---------------------------------------------------------------------------
// Store interface
// ---------------------------------------------------------------------------

export interface WorkflowStore {
  /**
   * Insert a run for (automation, event) unless one already exists. Returns the
   * existing row with `created: false` on a duplicate, which makes retries of
   * the same dispatch idempotent.
   */
  createRunIfNew(
    entry: NewWorkflowRun,
  ): Promise<{ run: WorkflowRunRecord; created: boolean }>;
  getRun(id: string): Promise<WorkflowRunRecord | null>;
  updateRun(id: string, patch: WorkflowRunPatch): Promise<void>;

  /**
   * Insert an action log row unless its idempotency key already exists.
   * Returns the existing row with `created: false` on a duplicate so the caller
   * can reuse its stored status instead of executing the side effect again.
   */
  insertActionLogIfNew(
    entry: NewWorkflowActionLog,
  ): Promise<{ log: WorkflowActionLogRecord; created: boolean }>;
  getActionLog(id: string): Promise<WorkflowActionLogRecord | null>;
  updateActionLog(id: string, patch: WorkflowActionLogPatch): Promise<void>;

  insertApproval(entry: {
    actionLogId: string;
    channel: ApprovalChannel;
  }): Promise<WorkflowApprovalRecord>;
  getApprovalForActionLog(
    actionLogId: string,
  ): Promise<WorkflowApprovalRecord | null>;
  updateApproval(
    id: string,
    patch: { decision: ApprovalDecision; decidedAt: Date },
  ): Promise<void>;
}

// ---------------------------------------------------------------------------
// Drizzle implementation
// ---------------------------------------------------------------------------

type WorkflowRunRow = typeof workflowRuns.$inferSelect;
type WorkflowActionLogRow = typeof actionLog.$inferSelect;
type ApprovalRow = typeof approvals.$inferSelect;

function mapRun(row: WorkflowRunRow): WorkflowRunRecord {
  return {
    id: row.id,
    userId: row.user_id,
    automationId: row.automation_id,
    automationVersion: row.automation_version,
    triggerType: row.trigger_type,
    eventId: row.event_id,
    event: row.event as unknown as TriggerEvent,
    mode: row.mode,
    status: row.status,
    nextStep: row.next_step,
    stepOutputs: row.step_outputs as unknown as Record<
      string,
      JsonObject | null
    >,
    steps: row.steps as unknown as StepRunRecord[],
    error: row.error,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  };
}

function mapActionLog(row: WorkflowActionLogRow): WorkflowActionLogRecord {
  return {
    id: row.id,
    userId: row.user_id,
    automationId: row.automation_id,
    gmailId: row.gmail_id,
    workflowRunId: row.workflow_run_id,
    stepId: row.step_id,
    action: row.action,
    params: row.params as JsonObject,
    reason: row.reason,
    status: row.status,
    undoPayload: row.undo_payload as JsonObject | null,
    idempotencyKey: row.idempotency_key,
    error: row.error,
    createdAt: row.created_at,
  };
}

function mapApproval(row: ApprovalRow): WorkflowApprovalRecord {
  return {
    id: row.id,
    actionLogId: row.action_log_id,
    channel: row.channel,
    decision: row.decision,
    decidedAt: row.decided_at,
  };
}

/**
 * A store that refuses every call. Dry runs never persist (`WorkflowRunner`
 * skips the store entirely when `dryRun` is true), so passing this makes that
 * promise explicit and catches accidental writes in tests.
 */
export function createInactiveWorkflowStore(): WorkflowStore {
  const unavailable = (): never => {
    throw new Error("Workflow store is not available during a dry run");
  };
  return {
    createRunIfNew: unavailable,
    getRun: unavailable,
    updateRun: unavailable,
    insertActionLogIfNew: unavailable,
    getActionLog: unavailable,
    updateActionLog: unavailable,
    insertApproval: unavailable,
    getApprovalForActionLog: unavailable,
    updateApproval: unavailable,
  };
}

/** Drizzle-backed `WorkflowStore` for the worker. */
export function createDrizzleWorkflowStore(db: Database): WorkflowStore {
  return {
    async createRunIfNew(entry) {
      const inserted = await db
        .insert(workflowRuns)
        .values({
          user_id: entry.userId,
          automation_id: entry.automationId,
          automation_version: entry.automationVersion,
          trigger_type: entry.triggerType,
          event_id: entry.eventId,
          event: entry.event as unknown as Record<string, unknown>,
          mode: entry.mode,
          status: entry.status ?? "running",
          next_step: entry.nextStep ?? 0,
          step_outputs: (entry.stepOutputs ?? {}) as unknown as Record<
            string,
            unknown
          >,
          steps: entry.steps ?? [],
          error: entry.error ?? null,
          expires_at: entry.expiresAt,
        })
        .onConflictDoNothing({
          target: [workflowRuns.automation_id, workflowRuns.event_id],
        })
        .returning();

      const insertedRow = inserted[0];
      if (insertedRow) {
        return { run: mapRun(insertedRow), created: true };
      }

      const existing = await db
        .select()
        .from(workflowRuns)
        .where(
          and(
            eq(workflowRuns.automation_id, entry.automationId),
            eq(workflowRuns.event_id, entry.eventId),
          ),
        )
        .limit(1);

      const row = existing[0];
      if (!row) {
        throw new Error("Failed to create or load workflow run");
      }
      return { run: mapRun(row), created: false };
    },

    async getRun(id) {
      const rows = await db
        .select()
        .from(workflowRuns)
        .where(eq(workflowRuns.id, id))
        .limit(1);
      const row = rows[0];
      return row ? mapRun(row) : null;
    },

    async updateRun(id, patch) {
      const values: Partial<typeof workflowRuns.$inferInsert> = {};
      if (patch.status !== undefined) values.status = patch.status;
      if (patch.nextStep !== undefined) values.next_step = patch.nextStep;
      if (patch.stepOutputs !== undefined) {
        values.step_outputs = patch.stepOutputs as unknown as Record<
          string,
          unknown
        >;
      }
      if (patch.steps !== undefined) values.steps = patch.steps;
      if (patch.error !== undefined) values.error = patch.error;
      if (patch.expiresAt !== undefined) values.expires_at = patch.expiresAt;
      if (Object.keys(values).length === 0) return;

      await db.update(workflowRuns).set(values).where(eq(workflowRuns.id, id));
    },

    async insertActionLogIfNew(entry) {
      const inserted = await db
        .insert(actionLog)
        .values({
          user_id: entry.userId,
          automation_id: entry.automationId,
          gmail_id: entry.gmailId ?? null,
          workflow_run_id: entry.workflowRunId,
          step_id: entry.stepId,
          action: entry.action,
          params: entry.params as Record<string, unknown>,
          reason: entry.reason,
          status: entry.status,
          undo_payload: entry.undoPayload ?? null,
          idempotency_key: entry.idempotencyKey,
          error: entry.error ?? null,
        })
        .onConflictDoNothing({ target: actionLog.idempotency_key })
        .returning();

      const insertedRow = inserted[0];
      if (insertedRow) {
        return { log: mapActionLog(insertedRow), created: true };
      }

      const existing = await db
        .select()
        .from(actionLog)
        .where(eq(actionLog.idempotency_key, entry.idempotencyKey))
        .limit(1);

      const row = existing[0];
      if (!row) throw new Error("Failed to insert or load action log");
      return { log: mapActionLog(row), created: false };
    },

    async getActionLog(id) {
      const rows = await db
        .select()
        .from(actionLog)
        .where(eq(actionLog.id, id))
        .limit(1);
      const row = rows[0];
      return row ? mapActionLog(row) : null;
    },

    async updateActionLog(id, patch) {
      const values: Partial<typeof actionLog.$inferInsert> = {};
      if (patch.status !== undefined) values.status = patch.status;
      if (patch.undoPayload !== undefined) {
        values.undo_payload = patch.undoPayload as Record<string, unknown> | null;
      }
      if (patch.error !== undefined) values.error = patch.error;
      if (patch.reason !== undefined) values.reason = patch.reason;
      if (Object.keys(values).length === 0) return;

      await db.update(actionLog).set(values).where(eq(actionLog.id, id));
    },

    async insertApproval(entry) {
      const inserted = await db
        .insert(approvals)
        .values({
          action_log_id: entry.actionLogId,
          channel: entry.channel,
        })
        .returning();

      const row = inserted[0];
      if (!row) throw new Error("Failed to insert approval");
      return mapApproval(row);
    },

    async getApprovalForActionLog(actionLogId) {
      const rows = await db
        .select()
        .from(approvals)
        .where(eq(approvals.action_log_id, actionLogId))
        .limit(1);
      const row = rows[0];
      return row ? mapApproval(row) : null;
    },

    async updateApproval(id, patch) {
      await db
        .update(approvals)
        .set({ decision: patch.decision, decided_at: patch.decidedAt })
        .where(eq(approvals.id, id));
    },
  };
}
