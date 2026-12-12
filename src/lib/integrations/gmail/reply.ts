/**
 * Reply builder shared by `gmail.create_draft_reply` and `gmail.reply`.
 *
 * The subject/proper `In-Reply-To`/`References` headers are derived from the
 * message being replied to. Reply-all adds the thread's other participants
 * (original To/Cc, minus the connected account and duplicates) to `To`.
 */
import type { gmail_v1 } from "googleapis";

import { getHeader, parseAddress } from "@/lib/google/parse-message";

import { buildTextRaw, parseAddressList } from "./mime";

export type DraftReply = {
  /** base64url-encoded RFC 2822 message, ready for `drafts.create`. */
  raw: string;
  threadId: string;
  /** Comma-separated recipient header. */
  to: string;
  subject: string;
};

export type ReplyOptions = {
  /** Add the original To/Cc participants (except the connected account). */
  replyAll?: boolean;
  /** The connected account, never re-added as a recipient. */
  ownAddress?: string;
};

/**
 * Build a reply for `message`: correct recipients, `Re:` subject,
 * `In-Reply-To` / `References` headers, and the drafts.create wire shape.
 */
export function buildDraftReply(
  message: gmail_v1.Schema$Message,
  body: string,
  options: ReplyOptions = {},
): DraftReply {
  const primary = getHeader(message, "reply-to") || getHeader(message, "from");
  const primaryAddress = parseAddress(primary);
  const ownAddress = options.ownAddress?.trim().toLowerCase() ?? "";
  const recipients = [primary];

  if (options.replyAll) {
    const candidates = [
      ...parseAddressList(getHeader(message, "to")),
      ...parseAddressList(getHeader(message, "cc")),
    ];
    for (const address of candidates) {
      const lower = address.toLowerCase();
      if (!lower || lower === ownAddress || lower === primaryAddress) continue;
      if (recipients.some((entry) => parseAddress(entry) === lower)) continue;
      recipients.push(address);
    }
  }

  const originalSubject = getHeader(message, "subject");
  const subject = /^re:/i.test(originalSubject.trim())
    ? originalSubject.trim()
    : `Re: ${originalSubject}`;
  const messageId = getHeader(message, "message-id").trim();
  const references = getHeader(message, "references").trim();
  const fullReferences = messageId
    ? references
      ? `${references} ${messageId}`
      : messageId
    : "";

  const raw = buildTextRaw({
    to: recipients,
    subject,
    body,
    inReplyTo: messageId || undefined,
    references: fullReferences || undefined,
  });

  return {
    raw,
    threadId: message.threadId ?? "",
    to: recipients.join(", "),
    subject,
  };
}
