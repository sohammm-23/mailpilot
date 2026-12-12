/**
 * `gmail-send-draft`: finish a delayed Gmail send once its undo window elapses.
 *
 * The action created a draft and enqueued this job with `startAfter`. By the
 * time it runs the action may have been undone (log status `undone`) or the
 * draft deleted, so both are re-checked before `drafts.send`. The sent message
 * id is recorded in `scan_state` so undo can answer "Already sent".
 */
import type { gmail_v1 } from "googleapis";
import type { Job, PgBoss } from "pg-boss";
import { z } from "zod";

import { createGoogleServices } from "../../lib/integrations/google-services";
import {
  isSendingAction,
  markMessageSent,
  readSendActionLog,
  type SendActionLogRecord,
} from "../../lib/integrations/gmail/store";
import { JOBS } from "../../lib/queue";

const USER_ID = "me";

export const gmailSendDraftJobData = z.object({
  userId: z.string().min(1),
  actionLogId: z.string().min(1),
  draftId: z.string().min(1),
});

export type GmailSendDraftJobData = z.infer<typeof gmailSendDraftJobData>;

export type GmailSendDraftLogger = {
  warn(message: string, context?: Record<string, unknown>): void;
};

export type GmailSendDraftDeps = {
  loadActionLog(actionLogId: string): Promise<SendActionLogRecord | null>;
  getGmail(userId: string): Promise<gmail_v1.Gmail>;
  markSent(
    userId: string,
    actionLogId: string,
    sentMessageId: string,
  ): Promise<void>;
  logger?: GmailSendDraftLogger;
};

const defaultLogger: GmailSendDraftLogger = {
  warn(message, context) {
    console.warn(`[gmail-send-draft] ${message}`, context ?? {});
  },
};

function isNotFound(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const candidate = error as {
    code?: unknown;
    status?: unknown;
    response?: { status?: unknown };
  };
  return [candidate.code, candidate.status, candidate.response?.status].some(
    (value) => Number(value) === 404,
  );
}

/** Run one delayed send. Exported for focused tests. */
export async function runGmailSendDraftJob(
  job: Job<unknown>,
  deps: GmailSendDraftDeps,
): Promise<void> {
  const logger = deps.logger ?? defaultLogger;
  const parsed = gmailSendDraftJobData.safeParse(job.data);
  if (!parsed.success) {
    logger.warn("ignoring invalid job data", {
      error: z.prettifyError(parsed.error),
    });
    return;
  }

  const { userId, actionLogId, draftId } = parsed.data;
  const log = await deps.loadActionLog(actionLogId);
  if (!log) {
    logger.warn("action log not found; not sending", { actionLogId });
    return;
  }
  if (log.userId !== userId) {
    logger.warn("action log belongs to another user; not sending", {
      actionLogId,
    });
    return;
  }
  // Undone / failed / suggested rows must never reach Gmail.
  if (log.status !== "done") return;
  if (!isSendingAction(log.action)) {
    logger.warn("action is not a sending action; not sending", {
      actionLogId,
      action: log.action,
    });
    return;
  }

  const gmail = await deps.getGmail(userId);

  try {
    await gmail.users.drafts.get({
      userId: USER_ID,
      id: draftId,
      format: "metadata",
    });
  } catch (error) {
    if (isNotFound(error)) {
      logger.warn("draft no longer exists; not sending", { draftId });
      return;
    }
    throw error;
  }

  const res = await gmail.users.drafts.send({
    userId: USER_ID,
    requestBody: { id: draftId },
  });
  const sentMessageId = res.data.id;
  if (sentMessageId) {
    await deps.markSent(userId, actionLogId, sentMessageId);
  }
}

/** Production dependencies (real DB + the user's Google clients). */
export function createGmailSendDraftDeps(
  overrides: Partial<GmailSendDraftDeps> = {},
): GmailSendDraftDeps {
  return {
    loadActionLog: overrides.loadActionLog ?? readSendActionLog,
    getGmail:
      overrides.getGmail ??
      (async (userId) => (await createGoogleServices(userId)).gmail),
    markSent:
      overrides.markSent ??
      ((userId, actionLogId, sentMessageId) =>
        markMessageSent(userId, actionLogId, sentMessageId, new Date())),
    logger: overrides.logger,
  };
}

export async function registerGmailSendDraftJob(boss: PgBoss): Promise<void> {
  const deps = createGmailSendDraftDeps();
  await boss.work<unknown>(JOBS.GMAIL_SEND_DRAFT, async (jobs: Job<unknown>[]) => {
    for (const job of jobs) {
      await runGmailSendDraftJob(job, deps);
    }
  });
  console.log(`[worker] registered ${JOBS.GMAIL_SEND_DRAFT}`);
}
