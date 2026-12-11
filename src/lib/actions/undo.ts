import { getExecutor, isActionType } from "./registry";
import type { ActionDeps } from "./store";
import {
  ActionLogNotFoundError,
  ActionNotUndoableError,
  ActionOwnershipError,
  ActionStateError,
} from "./types";

/**
 * Undo an executed action (`status = "done"`).
 *
 * Only the owner may undo, only actions with an `undo` implementation can be
 * undone, and undoing an already-undone row is a no-op (`alreadyUndone: true`)
 * so the UI can safely retry the request.
 */

export type UndoResult = {
  actionLogId: string;
  alreadyUndone: boolean;
};

export async function undoAction(
  actionLogId: string,
  userId: string,
  deps: ActionDeps,
): Promise<UndoResult> {
  const log = await deps.store.getActionLog(actionLogId);
  if (!log) throw new ActionLogNotFoundError(actionLogId);
  if (log.userId !== userId) throw new ActionOwnershipError();

  if (log.status === "undone") {
    return { actionLogId: log.id, alreadyUndone: true };
  }
  if (log.status !== "done") {
    throw new ActionStateError(
      `Cannot undo an action in status "${log.status}"`,
    );
  }
  if (!isActionType(log.action)) {
    throw new ActionStateError(`Unknown action type "${log.action}"`);
  }

  const executor = getExecutor(log.action);
  if (!executor.undo) {
    throw new ActionNotUndoableError(log.action);
  }

  await executor.undo(log.undoPayload ?? {}, {
    userId,
    gmail: deps.gmail,
    calendar: deps.calendar,
  });
  await deps.store.updateActionLog(log.id, { status: "undone" });

  return { actionLogId: log.id, alreadyUndone: false };
}
