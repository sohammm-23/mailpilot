/**
 * Exfiltration guard.
 *
 * Some actions send to a recipient chosen by the TRIGGERING message (reply to
 * the email's sender, reply to the SMS sender, mailto unsubscribe). Anyone can
 * email or text you, so that recipient is attacker-controllable. If the same
 * workflow also reads OTHER private data (search your mail, list your calendar,
 * read your sheets, fetch attachments), an attacker could send you a message
 * purely to receive that data in the reply.
 *
 * Rule: a workflow may not combine a sender-chosen-recipient action with a
 * private-data-reading action. Replying with content derived from the incoming
 * message itself is still allowed. Enforced at compile/save (validateWorkflow)
 * and again at run time (runner) so stored workflows are covered too.
 */
import type { Workflow } from "@/lib/workflow/types";

/** Actions whose recipient comes from the triggering message, not the user. */
export const SENDER_RECIPIENT_ACTIONS = new Set([
  "gmail.reply",
  "gmail.unsubscribe",
  "ios.reply_to_sender",
]);

/** Actions that read the user's private data beyond the triggering message. */
export const PRIVATE_READ_ACTIONS = new Set([
  "gmail.search",
  "gmail.get_attachments",
  "calendar.list_events",
  "calendar.find_conflicts",
  "sheets.find_rows",
  "sheets.read_summary",
]);

export function exfiltrationViolations(workflow: Workflow): string[] {
  const types = workflow.steps.map((step) => step.type);
  const replies = types.filter((type) => SENDER_RECIPIENT_ACTIONS.has(type));
  const reads = types.filter((type) => PRIVATE_READ_ACTIONS.has(type));
  if (replies.length === 0 || reads.length === 0) return [];
  return [
    `For your privacy, a workflow that replies to the sender (${[...new Set(replies)].join(", ")}) can't also read your other data (${[...new Set(reads)].join(", ")}). Anyone can message you, so they could use the reply to read your data. Send it to an address you type instead, or remove the data-reading step.`,
  ];
}
