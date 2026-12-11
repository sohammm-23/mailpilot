import { createHash } from "node:crypto";

import type { calendar_v3, gmail_v1 } from "googleapis";

import { actionSchema, type Action } from "@/lib/engine/rule-schema";
import type { EmailFacts } from "@/lib/email/types";
import type { LLMProvider } from "@/lib/llm/types";

import { getExecutor } from "./registry";
import { sanitizeError } from "./sanitize";
import type { ActionLogRecord, ActionStore } from "./store";
import type { ActionStatus } from "./types";
import { ActionStateError } from "./types";

/**
 * `runActions` — the single entry point used by the rule engine for every
 * automation run.
 *
 * Idempotency: each action gets a key derived from
 * (user, automation, message, action index, action type). The log row is
 * inserted first with `ON CONFLICT DO NOTHING`; if the row already exists the
 * action is skipped. This makes retries of the same job safe even when a crash
 * happened after the Gmail mutation but before the log update.
 *
 * Trust modes:
 * - `suggest` → log only (`suggested`)
 * - `approve` → log + approval row (`pending`), never execute
 * - `auto` → execute immediately, log `done`/`failed`
 */

export type RunActionsMode = "suggest" | "approve" | "auto";

export type RunActionsParams = {
  userId: string;
  automationId: string | null;
  mode: RunActionsMode;
  email: EmailFacts;
  actions: Action[];
  reasons: string[];
};

export type RunActionsDeps = {
  store: ActionStore;
  gmail: gmail_v1.Gmail;
  calendar?: calendar_v3.Calendar;
  llm?: LLMProvider;
};

export type ActionRunOutcome =
  | Extract<ActionStatus, "suggested" | "pending" | "done" | "failed">
  | "skipped";

export type ActionRunResult = {
  actionLogId: string | null;
  type: Action["type"];
  status: ActionRunOutcome;
  summary: string;
  error?: string;
};

/** Shape persisted in `action_log.params`. Deliberately excludes the body. */
export type StoredActionParams = {
  action: Action;
  email: {
    threadId: string;
    /** Label ids as they were *before* the action ran (the undo baseline). */
    labelIds: string[];
  };
};

export function buildIdempotencyKey(
  userId: string,
  automationId: string | null,
  gmailId: string,
  index: number,
  type: Action["type"],
): string {
  return createHash("sha256")
    .update(`${userId}:${automationId}:${gmailId}:${index}:${type}`)
    .digest("hex");
}

function assertNever(value: never): never {
  throw new Error(`Unhandled action type: ${String(value)}`);
}

/** Human-readable, side-effect-free description of an action. */
export function describeAction(action: Action): string {
  switch (action.type) {
    case "star":
      return "star the email";
    case "unstar":
      return "unstar the email";
    case "add_label":
      return `add label "${action.label}"`;
    case "archive":
      return "archive the email";
    case "mark_read":
      return "mark the email as read";
    case "create_calendar_event":
      return "create a calendar event";
    case "telegram_notify":
      return "send a Telegram notification";
    case "followup_reminder":
      return "create a follow-up reminder";
    default:
      return assertNever(action);
  }
}

export function buildReason(reasons: string[], summary: string): string {
  return [...reasons, summary]
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .join("; ");
}

export function serializeActionParams(
  action: Action,
  email: EmailFacts,
): Record<string, unknown> {
  const stored: StoredActionParams = {
    action,
    email: { threadId: email.threadId, labelIds: [...email.labelIds] },
  };
  return stored as unknown as Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringField(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function stringArrayField(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

/** Re-validate the action stored at log time (it came from the database). */
export function readStoredAction(params: Record<string, unknown>): Action {
  const parsed = actionSchema.safeParse(params.action);
  if (!parsed.success) {
    throw new ActionStateError("Stored action is not valid");
  }
  return parsed.data;
}

/**
 * Rebuild the `EmailFacts` needed by an executor from the snapshot in the log.
 * Text fields are intentionally empty: they were never persisted.
 */
export function readEmailSnapshot(log: ActionLogRecord): EmailFacts {
  const snapshot = isRecord(log.params.email) ? log.params.email : {};
  return {
    gmailId: log.gmailId,
    threadId: stringField(snapshot.threadId),
    from: "",
    fromAddress: "",
    to: "",
    subject: "",
    snippet: "",
    bodyText: "",
    labelIds: stringArrayField(snapshot.labelIds),
    hasAttachment: false,
    receivedAt: new Date(0),
  };
}

export async function runActions(
  params: RunActionsParams,
  deps: RunActionsDeps,
): Promise<ActionRunResult[]> {
  const results: ActionRunResult[] = [];
  const { userId, automationId, email, mode } = params;

  for (const [index, action] of params.actions.entries()) {
    const description = describeAction(action);
    const idempotencyKey = buildIdempotencyKey(
      userId,
      automationId,
      email.gmailId,
      index,
      action.type,
    );

    const log = await deps.store.insertActionLogIfNew({
      userId,
      automationId,
      gmailId: email.gmailId,
      action: action.type,
      params: serializeActionParams(action, email),
      reason: buildReason(params.reasons, description),
      status: mode === "suggest" ? "suggested" : "pending",
      undoPayload: null,
      idempotencyKey,
      error: null,
    });

    if (!log) {
      // Another run (or an earlier retry) already handled this action.
      results.push({
        actionLogId: null,
        type: action.type,
        status: "skipped",
        summary: "already handled",
      });
      continue;
    }

    if (mode === "suggest") {
      results.push({
        actionLogId: log.id,
        type: action.type,
        status: "suggested",
        summary: description,
      });
      continue;
    }

    if (mode === "approve") {
      await deps.store.insertApproval({ actionLogId: log.id, channel: "web" });
      results.push({
        actionLogId: log.id,
        type: action.type,
        status: "pending",
        summary: description,
      });
      continue;
    }

    // mode === "auto": execute this action in isolation so one failure does not
    // stop the rest of the rule's actions.
    try {
      const executor = getExecutor(action.type);
      const outcome = await executor.execute(action, {
        userId,
        email,
        gmail: deps.gmail,
        automationId,
        calendar: deps.calendar,
        llm: deps.llm,
      });

      await deps.store.updateActionLog(log.id, {
        status: "done",
        undoPayload: outcome.undoPayload,
        error: null,
        reason: buildReason(params.reasons, outcome.summary),
      });

      results.push({
        actionLogId: log.id,
        type: action.type,
        status: "done",
        summary: outcome.summary,
      });
    } catch (error) {
      const message = sanitizeError(error);
      await deps.store.updateActionLog(log.id, {
        status: "failed",
        error: message,
      });
      results.push({
        actionLogId: log.id,
        type: action.type,
        status: "failed",
        summary: description,
        error: message,
      });
    }
  }

  return results;
}
