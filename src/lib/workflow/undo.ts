/**
 * Undo one v2 workflow side effect (`workflow_run_id` set).
 *
 * Ownership is checked, only `done` actions with an undo implementation can be
 * undone, and repeating the call is a safe no-op (`alreadyUndone: true`).
 */
import {
  ActionLogNotFoundError,
  ActionNotUndoableError,
  ActionOwnershipError,
  ActionStateError,
} from "@/lib/actions/types";
import type { WorkflowRegistry } from "@/lib/workflow/registry";
import type { WorkflowStore } from "@/lib/workflow/store";
import type { StepContext } from "@/lib/workflow/types";

import type { WorkflowContextParams } from "./runner";

export type UndoStepDeps = {
  store: WorkflowStore;
  registry: WorkflowRegistry;
  createContext(params: WorkflowContextParams): StepContext;
  clock?: () => Date;
};

export type UndoStepResult = {
  actionLogId: string;
  alreadyUndone: boolean;
};

export async function undoStep(
  actionLogId: string,
  userId: string,
  deps: UndoStepDeps,
): Promise<UndoStepResult> {
  const log = await deps.store.getActionLog(actionLogId);
  if (!log) throw new ActionLogNotFoundError(actionLogId);
  if (log.userId !== userId) throw new ActionOwnershipError();

  if (log.workflowRunId === null) {
    throw new ActionStateError(
      "Only v2 workflow steps can be undone with undoStep",
    );
  }

  if (log.status === "undone") {
    return { actionLogId: log.id, alreadyUndone: true };
  }
  if (log.status !== "done") {
    throw new ActionStateError(
      `Cannot undo an action in status "${log.status}"`,
    );
  }

  const action = deps.registry.getAction(log.action);
  if (!action.undoable || !action.undo) {
    throw new ActionNotUndoableError(log.action);
  }

  const run = await deps.store.getRun(log.workflowRunId);
  const clock = deps.clock ?? (() => new Date());

  const ctx = deps.createContext({
    userId,
    automationId: log.automationId,
    eventId: run?.eventId ?? log.id,
    dryRun: false,
    now: clock,
  });

  await action.undo(log.undoPayload ?? {}, ctx);
  await deps.store.updateActionLog(log.id, { status: "undone" });

  return { actionLogId: log.id, alreadyUndone: false };
}
