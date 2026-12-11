import type { calendar_v3, gmail_v1 } from "googleapis";

import type { EmailFacts } from "@/lib/email/types";
import type { actionLog, approvals } from "@/lib/db/schema";
import type { Action } from "@/lib/engine/rule-schema";
import type { LLMProvider } from "@/lib/llm/types";

/**
 * Shared contracts for the action layer (see docs/PLAN.md, milestones M2/M3).
 *
 * Executors receive the *before* state through `ctx.email` (Gmail label ids are
 * authoritative) and return an `undoPayload` describing how to restore exactly
 * that state. Undo payloads are persisted as JSON, so they must never contain
 * tokens, keys or email bodies.
 */

export type ActionContext = {
  userId: string;
  email: EmailFacts;
  gmail: gmail_v1.Gmail;
  automationId: string | null;
  /** Present when the caller can build one (calendar actions). */
  calendar?: calendar_v3.Calendar;
  /** Present when the caller can build the user's provider (LLM-assisted actions). */
  llm?: LLMProvider;
};

export type ActionResult = {
  undoPayload: Record<string, unknown> | null;
  summary: string;
};

export interface ActionExecutor<A extends Action = Action> {
  type: A["type"];
  execute(action: A, ctx: ActionContext): Promise<ActionResult>;
  undo?(
    undoPayload: Record<string, unknown>,
    ctx: {
      userId: string;
      gmail: gmail_v1.Gmail;
      calendar?: calendar_v3.Calendar;
    },
  ): Promise<void>;
}

/**
 * Thrown by actions that are declared in the rule schema but not implemented
 * yet. The registry keeps their slot so adding the implementation later needs
 * no changes anywhere else.
 */
export class ActionNotAvailableError extends Error {}

/** Status values accepted by `action_log.status` (kept in sync with the enum). */
export type ActionStatus = typeof actionLog.$inferSelect.status;

/** Approval channel values accepted by `approvals.channel`. */
export type ApprovalChannel = typeof approvals.$inferSelect.channel;

/** Approval decisions, without the `null` "not decided yet" state. */
export type ApprovalDecision = NonNullable<
  typeof approvals.$inferSelect.decision
>;

/** The action log row does not exist (or was already deleted). */
export class ActionLogNotFoundError extends Error {
  constructor(actionLogId: string) {
    super(`Action log "${actionLogId}" was not found`);
    this.name = "ActionLogNotFoundError";
  }
}

/** The row exists but belongs to a different user. Never act on it. */
export class ActionOwnershipError extends Error {
  constructor() {
    super("Action log belongs to another user");
    this.name = "ActionOwnershipError";
  }
}

/** The action cannot be approved/rejected/undone in its current status. */
export class ActionStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ActionStateError";
  }
}

/** The action has no undo implementation (e.g. an informational action). */
export class ActionNotUndoableError extends Error {
  constructor(actionType: string) {
    super(`Action "${actionType}" cannot be undone`);
    this.name = "ActionNotUndoableError";
  }
}
