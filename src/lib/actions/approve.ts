import type { calendar_v3, gmail_v1 } from "googleapis";

import type { LLMProvider } from "@/lib/llm/types";

import { getExecutor } from "./registry";
import { readEmailSnapshot, readStoredAction } from "./runner";
import { sanitizeError } from "./sanitize";
import type { ActionStore } from "./store";
import {
  ActionLogNotFoundError,
  ActionOwnershipError,
  ActionStateError,
} from "./types";

/**
 * Approve / reject for actions recorded in `approve` trust mode.
 *
 * A rejected action is stored as `action_log.status = "undone"` with
 * `error = "rejected"`: nothing ever ran, so there is nothing to undo, and the
 * `done`/`failed` statuses are reserved for executed actions. Keeping
 * `undone` also means `undoAction` treats it as a no-op instead of trying to
 * reverse a change that never happened.
 */

export const REJECTED_ERROR = "rejected";

export type ApprovalDeps = {
  store: ActionStore;
  gmail: gmail_v1.Gmail;
  calendar?: calendar_v3.Calendar;
  llm?: LLMProvider;
  /**
   * Lazily resolve the user's provider. Only called for actions that need it
   * (calendar extraction), so approving a plain Gmail action never requires an
   * LLM configuration.
   */
  resolveLlm?: () => Promise<LLMProvider>;
  now?: () => Date;
};

export type ApproveResult = {
  actionLogId: string;
  status: "done" | "failed";
  summary: string;
  error?: string;
};

export type RejectResult = {
  actionLogId: string;
  status: "undone";
};

export async function approveAction(
  actionLogId: string,
  userId: string,
  deps: ApprovalDeps,
): Promise<ApproveResult> {
  const log = await deps.store.getActionLog(actionLogId);
  if (!log) throw new ActionLogNotFoundError(actionLogId);
  if (log.userId !== userId) throw new ActionOwnershipError();
  if (log.status !== "pending") {
    throw new ActionStateError(
      `Cannot approve an action in status "${log.status}"`,
    );
  }

  const approval = await deps.store.getApprovalForActionLog(log.id);
  if (!approval) {
    throw new ActionStateError("Pending action has no approval record");
  }

  const action = readStoredAction(log.params);
  const decidedAt = deps.now?.() ?? new Date();

  // Record the user's decision first: even if Gmail fails, the approval is
  // history, and the action log captures the failure.
  await deps.store.updateApproval(approval.id, {
    decision: "approved",
    decidedAt,
  });

  try {
    const executor = getExecutor(action.type);
    const llm =
      action.type === "create_calendar_event"
        ? (deps.llm ?? (await deps.resolveLlm?.()))
        : deps.llm;
    const outcome = await executor.execute(action, {
      userId,
      email: readEmailSnapshot(log),
      gmail: deps.gmail,
      automationId: log.automationId,
      calendar: deps.calendar,
      llm,
    });

    await deps.store.updateActionLog(log.id, {
      status: "done",
      undoPayload: outcome.undoPayload,
      error: null,
    });

    return {
      actionLogId: log.id,
      status: "done",
      summary: outcome.summary,
    };
  } catch (error) {
    const message = sanitizeError(error);
    await deps.store.updateActionLog(log.id, {
      status: "failed",
      error: message,
    });
    return {
      actionLogId: log.id,
      status: "failed",
      summary: "approved action failed",
      error: message,
    };
  }
}

export async function rejectAction(
  actionLogId: string,
  userId: string,
  deps: ApprovalDeps,
): Promise<RejectResult> {
  const log = await deps.store.getActionLog(actionLogId);
  if (!log) throw new ActionLogNotFoundError(actionLogId);
  if (log.userId !== userId) throw new ActionOwnershipError();

  // Rejecting twice is harmless; keep it idempotent.
  if (log.status === "undone" && log.error === REJECTED_ERROR) {
    return { actionLogId: log.id, status: "undone" };
  }
  if (log.status !== "pending") {
    throw new ActionStateError(
      `Cannot reject an action in status "${log.status}"`,
    );
  }

  const approval = await deps.store.getApprovalForActionLog(log.id);
  if (approval) {
    await deps.store.updateApproval(approval.id, {
      decision: "rejected",
      decidedAt: deps.now?.() ?? new Date(),
    });
  }

  await deps.store.updateActionLog(log.id, {
    status: "undone",
    error: REJECTED_ERROR,
  });

  return { actionLogId: log.id, status: "undone" };
}
