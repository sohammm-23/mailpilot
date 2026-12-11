import type { gmail_v1 } from "googleapis";
import { vi } from "vitest";

import type { EmailFacts } from "@/lib/email/types";

import type {
  ActionLogRecord,
  ActionLogPatch,
  ActionStore,
  ApprovalRecord,
  NewActionLog,
} from "./store";
import type { ApprovalChannel, ApprovalDecision } from "./types";

/**
 * Test-only helpers. Not exported from the package index and never imported by
 * production code.
 */

export type FakeStore = ActionStore & {
  logs: ActionLogRecord[];
  approvals: ApprovalRecord[];
};

export function createFakeStore(): FakeStore {
  let logSeq = 0;
  let approvalSeq = 0;
  const logs: ActionLogRecord[] = [];
  const approvals: ApprovalRecord[] = [];

  return {
    logs,
    approvals,

    async insertActionLogIfNew(entry: NewActionLog) {
      if (logs.some((row) => row.idempotencyKey === entry.idempotencyKey)) {
        return null;
      }
      logSeq += 1;
      const row: ActionLogRecord = {
        ...entry,
        id: `log-${logSeq}`,
        createdAt: new Date(2026, 0, 1, 0, 0, logSeq),
      };
      logs.push(row);
      return row;
    },

    async getActionLog(id: string) {
      return logs.find((row) => row.id === id) ?? null;
    },

    async updateActionLog(id: string, patch: ActionLogPatch) {
      const row = logs.find((candidate) => candidate.id === id);
      if (!row) throw new Error(`FakeStore: unknown action log ${id}`);
      Object.assign(row, patch);
    },

    async insertApproval(entry: {
      actionLogId: string;
      channel: ApprovalChannel;
    }) {
      approvalSeq += 1;
      const row: ApprovalRecord = {
        id: `approval-${approvalSeq}`,
        actionLogId: entry.actionLogId,
        channel: entry.channel,
        decision: null,
        decidedAt: null,
      };
      approvals.push(row);
      return row;
    },

    async getApprovalForActionLog(actionLogId: string) {
      return (
        approvals.filter((row) => row.actionLogId === actionLogId).at(-1) ??
        null
      );
    },

    async updateApproval(
      id: string,
      patch: { decision: ApprovalDecision; decidedAt: Date },
    ) {
      const row = approvals.find((candidate) => candidate.id === id);
      if (!row) throw new Error(`FakeStore: unknown approval ${id}`);
      row.decision = patch.decision;
      row.decidedAt = patch.decidedAt;
    },
  };
}

export type MockGmail = {
  gmail: gmail_v1.Gmail;
  messagesModify: ReturnType<typeof vi.fn>;
  labelsList: ReturnType<typeof vi.fn>;
  labelsCreate: ReturnType<typeof vi.fn>;
  labelsDelete: ReturnType<typeof vi.fn>;
};

export function createMockGmail(
  overrides: {
    messagesModify?: ReturnType<typeof vi.fn>;
    labelsList?: ReturnType<typeof vi.fn>;
    labelsCreate?: ReturnType<typeof vi.fn>;
    labelsDelete?: ReturnType<typeof vi.fn>;
  } = {},
): MockGmail {
  const messagesModify =
    overrides.messagesModify ?? vi.fn(async () => ({ data: {} }));
  const labelsList =
    overrides.labelsList ?? vi.fn(async () => ({ data: { labels: [] } }));
  const labelsCreate =
    overrides.labelsCreate ?? vi.fn(async () => ({ data: { id: "Label_new" } }));
  const labelsDelete =
    overrides.labelsDelete ?? vi.fn(async () => ({ data: {} }));

  const gmail = {
    users: {
      messages: { modify: messagesModify },
      labels: { list: labelsList, create: labelsCreate, delete: labelsDelete },
    },
  } as unknown as gmail_v1.Gmail;

  return { gmail, messagesModify, labelsList, labelsCreate, labelsDelete };
}

export function makeEmail(overrides: Partial<EmailFacts> = {}): EmailFacts {
  return {
    gmailId: "m1",
    threadId: "t1",
    from: "Ana <ana@example.com>",
    fromAddress: "ana@example.com",
    to: "me@example.com",
    subject: "Hello",
    snippet: "A snippet",
    bodyText: "The full body — must never be persisted.",
    labelIds: ["INBOX", "UNREAD"],
    hasAttachment: false,
    receivedAt: new Date(2026, 0, 1),
    ...overrides,
  };
}
