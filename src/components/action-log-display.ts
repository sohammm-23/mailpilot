import { describeAction } from "@/lib/engine/describe";
import { actionSchema } from "@/lib/engine/rule-schema";

/**
 * Display helpers for action-log rows. The action object is re-validated from
 * the stored `params` before it is described; unknown shapes fall back to the
 * raw action type instead of throwing on an old row.
 */

export function describeStoredAction(
  actionType: string,
  params: Record<string, unknown>,
): string {
  const parsed = actionSchema.safeParse(params.action);
  if (parsed.success) return describeAction(parsed.data);
  return actionType.replace(/_/g, " ");
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * A human label for the email an action refers to. The worker currently stores
 * only the thread id in `params.email`, but this reads `from`/`subject` when a
 * newer worker writes them, and always falls back to the Gmail id.
 */
export function emailLabel(
  params: Record<string, unknown>,
  gmailId: string | null,
  fallback?: { from?: string | null; subject?: string | null },
): string {
  const email = record(params.email);
  if (email) {
    const from = text(email.from) || text(email.fromAddress);
    const subject = text(email.subject);
    if (from && subject) return `${from} · ${subject}`;
    if (subject) return subject;
    if (from) return from;
  }

  const fallbackFrom = text(fallback?.from);
  const fallbackSubject = text(fallback?.subject);
  if (fallbackFrom && fallbackSubject) {
    return `${fallbackFrom} · ${fallbackSubject}`;
  }
  if (fallbackSubject) return fallbackSubject;
  if (fallbackFrom) return fallbackFrom;

  const threadId = email ? text(email.threadId) : "";
  if (threadId) return `Thread ${threadId}`;
  return gmailId ? `Message ${gmailId}` : "Automation run";
}
