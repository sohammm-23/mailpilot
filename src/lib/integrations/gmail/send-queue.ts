/**
 * Thin pg-boss seam for delayed Gmail sends.
 *
 * Actions create a draft and enqueue `gmail-send-draft` with `startAfter`; undo
 * cancels that job id before deleting the draft.
 */
import { getBoss, JOBS } from "@/lib/queue";

export type DelayedSendJobData = {
  userId: string;
  actionLogId: string;
  draftId: string;
};

/** Enqueue the delayed send. Returns the pg-boss job id stored in undo. */
export async function enqueueDelayedSend(
  data: DelayedSendJobData,
  startAfterSeconds: number,
): Promise<string> {
  const boss = await getBoss();
  const jobId = await boss.send(JOBS.GMAIL_SEND_DRAFT, data, {
    startAfter: Math.max(0, Math.trunc(startAfterSeconds)),
  });
  if (!jobId) {
    throw new Error("Could not schedule the email for sending");
  }
  return jobId;
}

/** Best-effort cancellation: the job may already be running or finished. */
export async function cancelDelayedSend(jobId: string): Promise<void> {
  const boss = await getBoss();
  try {
    await boss.cancel(JOBS.GMAIL_SEND_DRAFT, jobId);
  } catch {
    // Already sent, already cancelled, or no longer cancellable — undo still
    // deletes the draft, and the job re-checks the log before sending.
  }
}
