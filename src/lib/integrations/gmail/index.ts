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
    "React to incoming email and organise messages: label, star, archive, search and draft replies.",
  connection: "google",
  triggers: gmailTriggers,
  actions: gmailActions,
  limitations: [
    "Cannot send email — only draft replies are supported.",
    "Cannot delete or trash messages.",
    "Cannot forward messages.",
    "Cannot unsubscribe from mailing lists.",
  ],
};
