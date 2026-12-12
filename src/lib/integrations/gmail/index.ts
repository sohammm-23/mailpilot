import type { Integration } from "@/lib/workflow/types";

import { gmailActions } from "./actions";
import { gmailTriggers } from "./triggers";

/**
 * Gmail integration (id `gmail`, Google connection).
 *
 * Security model: email bodies are untrusted data. Actions only ever touch
 * the message named by `gmailId`; labels are literal names, never templates.
 */
export const gmailIntegration: Integration = {
  id: "gmail",
  title: "Gmail",
  description:
    "React to incoming email and manage it: label, star, archive, search, draft, send, reply, forward, trash, mark spam and unsubscribe, with sending safeguards.",
  connection: "google",
  triggers: gmailTriggers,
  actions: gmailActions,
  limitations: [
    "You can send email only to addresses you type (never addresses taken from an email).",
    "At most 20 emails per day.",
    "A 60-second undo window; after that a sent message cannot be undone.",
    "Trash keeps deleted mail recoverable for 30 days; mailpilot never permanently deletes anything.",
  ],
};
