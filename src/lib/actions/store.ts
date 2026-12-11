import { desc, eq } from "drizzle-orm";
import type { calendar_v3, gmail_v1 } from "googleapis";

import type { Database } from "@/lib/db";
import { actionLog, approvals } from "@/lib/db/schema";
import type { Action } from "@/lib/engine/rule-schema";

import type {
  ActionStatus,
  ApprovalChannel,
  ApprovalDecision,
} from "./types";

/**
 * Persistence seam for the action layer. `runActions`, `approveAction` and
 * `undoAction` only talk to this interface, which keeps them testable without a
 * database. `createDrizzleActionStore` wires the real implementation.
 */

export type NewActionLog = {
  userId: string;
  automationId: string | null;
  gmailId: string;
  action: Action["type"];
  params: Record<string, unknown>;
  reason: string;
  status: ActionStatus;
  undoPayload: Record<string, unknown> | null;
  idempotencyKey: string;
  error: string | null;
};

export type ActionLogRecord = NewActionLog & {
  id: string;
  createdAt: Date;
};

export type ActionLogPatch = {
  status?: ActionStatus;
  undoPayload?: Record<string, unknown> | null;
  error?: string | null;
  reason?: string;
};

export type ApprovalRecord = {
  id: string;
  actionLogId: string;
  channel: ApprovalChannel;
  decision: ApprovalDecision | null;
  decidedAt: Date | null;
};

export interface ActionStore {
  /**
   * Insert a log row unless a row with the same `idempotencyKey` already
   * exists. Returns the inserted row, or `null` when it was a duplicate.
   */
  insertActionLogIfNew(entry: NewActionLog): Promise<ActionLogRecord | null>;
  getActionLog(id: string): Promise<ActionLogRecord | null>;
  updateActionLog(id: string, patch: ActionLogPatch): Promise<void>;
  insertApproval(entry: {
    actionLogId: string;
    channel: ApprovalChannel;
  }): Promise<ApprovalRecord>;
  getApprovalForActionLog(actionLogId: string): Promise<ApprovalRecord | null>;
  updateApproval(
    id: string,
    patch: { decision: ApprovalDecision; decidedAt: Date },
  ): Promise<void>;
}

/** Dependencies shared by every operation that touches Gmail/Calendar. */
export type ActionDeps = {
  store: ActionStore;
  gmail: gmail_v1.Gmail;
  calendar?: calendar_v3.Calendar;
};

type ActionLogRow = typeof actionLog.$inferSelect;
type ApprovalRow = typeof approvals.$inferSelect;

function mapActionLog(row: ActionLogRow): ActionLogRecord {
  return {
    id: row.id,
    userId: row.user_id,
    automationId: row.automation_id,
    gmailId: row.gmail_id ?? "", // v1 rows always have one; v2 non-email runs use workflow_run_id
    action: row.action as Action["type"],
    params: row.params,
    reason: row.reason,
    status: row.status,
    undoPayload: row.undo_payload,
    idempotencyKey: row.idempotency_key,
    error: row.error,
    createdAt: row.created_at,
  };
}

function mapApproval(row: ApprovalRow): ApprovalRecord {
  return {
    id: row.id,
    actionLogId: row.action_log_id,
    channel: row.channel,
    decision: row.decision,
    decidedAt: row.decided_at,
  };
}

/** Drizzle-backed `ActionStore` for production and the worker. */
export function createDrizzleActionStore(db: Database): ActionStore {
  return {
    async insertActionLogIfNew(entry) {
      const inserted = await db
        .insert(actionLog)
        .values({
          user_id: entry.userId,
          automation_id: entry.automationId,
          gmail_id: entry.gmailId,
          action: entry.action,
          params: entry.params,
          reason: entry.reason,
          status: entry.status,
          undo_payload: entry.undoPayload,
          idempotency_key: entry.idempotencyKey,
          error: entry.error,
        })
        .onConflictDoNothing({ target: actionLog.idempotency_key })
        .returning();

      const row = inserted[0];
      return row ? mapActionLog(row) : null;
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
      const values: Partial<ActionLogRow> = {};
      if (patch.status !== undefined) values.status = patch.status;
      if (patch.undoPayload !== undefined) values.undo_payload = patch.undoPayload;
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
        .orderBy(desc(approvals.created_at))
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
