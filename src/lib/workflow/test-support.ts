/**
 * In-memory `WorkflowStore` and `StepContext` helpers for tests.
 *
 * Nothing here touches Postgres, the network or real LLMs.
 */
import type {
  NewWorkflowActionLog,
  NewWorkflowRun,
  WorkflowActionLogRecord,
  WorkflowApprovalRecord,
  WorkflowRunRecord,
  WorkflowRunPatch,
  WorkflowStore,
} from "@/lib/workflow/store";
import type { StepContext } from "@/lib/workflow/types";

let idCounter = 0;

function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${idCounter}`;
}

export type FakeWorkflowStore = WorkflowStore & {
  runs: WorkflowRunRecord[];
  logs: WorkflowActionLogRecord[];
  approvals: WorkflowApprovalRecord[];
};

export function createFakeWorkflowStore(): FakeWorkflowStore {
  const runs: WorkflowRunRecord[] = [];
  const logs: WorkflowActionLogRecord[] = [];
  const approvals: WorkflowApprovalRecord[] = [];

  function mustFindRun(id: string): WorkflowRunRecord {
    const run = runs.find((candidate) => candidate.id === id);
    if (!run) throw new Error(`fake store: run "${id}" not found`);
    return run;
  }

  const store: FakeWorkflowStore = {
    runs,
    logs,
    approvals,

    async createRunIfNew(entry: NewWorkflowRun) {
      const existing = runs.find(
        (run) =>
          run.automationId === entry.automationId &&
          run.eventId === entry.eventId,
      );
      if (existing) return { run: existing, created: false };

      const run: WorkflowRunRecord = {
        id: nextId("run"),
        userId: entry.userId,
        automationId: entry.automationId,
        automationVersion: entry.automationVersion,
        triggerType: entry.triggerType,
        eventId: entry.eventId,
        event: entry.event,
        mode: entry.mode,
        status: entry.status ?? "running",
        nextStep: entry.nextStep ?? 0,
        stepOutputs: { ...(entry.stepOutputs ?? {}) },
        steps: [...(entry.steps ?? [])],
        error: entry.error ?? null,
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        expiresAt: entry.expiresAt,
      };
      runs.push(run);
      return { run, created: true };
    },

    async getRun(id) {
      return runs.find((run) => run.id === id) ?? null;
    },

    async updateRun(id: string, patch: WorkflowRunPatch) {
      const run = mustFindRun(id);
      if (patch.status !== undefined) run.status = patch.status;
      if (patch.nextStep !== undefined) run.nextStep = patch.nextStep;
      if (patch.stepOutputs !== undefined) {
        run.stepOutputs = { ...patch.stepOutputs };
      }
      if (patch.steps !== undefined) run.steps = [...patch.steps];
      if (patch.error !== undefined) run.error = patch.error;
      if (patch.expiresAt !== undefined) run.expiresAt = patch.expiresAt;
    },

    async insertActionLogIfNew(entry: NewWorkflowActionLog) {
      const existing = logs.find(
        (log) => log.idempotencyKey === entry.idempotencyKey,
      );
      if (existing) return { log: existing, created: false };

      const log: WorkflowActionLogRecord = {
        id: nextId("log"),
        userId: entry.userId,
        automationId: entry.automationId,
        gmailId: entry.gmailId ?? null,
        workflowRunId: entry.workflowRunId,
        stepId: entry.stepId,
        action: entry.action,
        params: entry.params,
        reason: entry.reason,
        status: entry.status,
        undoPayload: entry.undoPayload ?? null,
        idempotencyKey: entry.idempotencyKey,
        error: entry.error ?? null,
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
      };
      logs.push(log);
      return { log, created: true };
    },

    async getActionLog(id) {
      return logs.find((log) => log.id === id) ?? null;
    },

    async updateActionLog(id, patch) {
      const log = logs.find((candidate) => candidate.id === id);
      if (!log) throw new Error(`fake store: action log "${id}" not found`);
      if (patch.status !== undefined) log.status = patch.status;
      if (patch.undoPayload !== undefined) log.undoPayload = patch.undoPayload;
      if (patch.error !== undefined) log.error = patch.error;
      if (patch.reason !== undefined) log.reason = patch.reason;
    },

    async insertApproval({ actionLogId, channel }) {
      const approval: WorkflowApprovalRecord = {
        id: nextId("approval"),
        actionLogId,
        channel,
        decision: null,
        decidedAt: null,
      };
      approvals.push(approval);
      return approval;
    },

    async getApprovalForActionLog(actionLogId) {
      const matching = approvals.filter(
        (approval) => approval.actionLogId === actionLogId,
      );
      return matching[matching.length - 1] ?? null;
    },

    async updateApproval(id, patch) {
      const approval = approvals.find((candidate) => candidate.id === id);
      if (!approval) throw new Error(`fake store: approval "${id}" not found`);
      approval.decision = patch.decision;
      approval.decidedAt = patch.decidedAt;
    },
  };

  return store;
}

export const TEST_NOW = new Date("2026-01-01T12:00:00.000Z");

export function createTestContext(
  overrides: Partial<StepContext> = {},
): StepContext {
  return {
    userId: "user-1",
    automationId: "automation-1",
    eventId: "event-1",
    getLlm: async () => {
      throw new Error("no LLM configured in this test");
    },
    get: async () => {
      throw new Error("no connection configured in this test");
    },
    now: () => TEST_NOW,
    dryRun: false,
    ...overrides,
  };
}
