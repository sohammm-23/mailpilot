import type { gmail_v1 } from "googleapis";

import type { EmailFacts } from "@/lib/email/types";

/** Bodies are only held in memory for evaluation; keep them small. */
export const MAX_BODY_CHARS = 4000;

const EMAIL_PATTERN =
  /[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+/i;

/** Header lookup that tolerates missing headers and case differences. */
export function getHeader(
  message: gmail_v1.Schema$Message,
  name: string,
): string {
  const headers = message.payload?.headers ?? [];
  const wanted = name.toLowerCase();
  const header = headers.find((item) => item.name?.toLowerCase() === wanted);
  return header?.value ?? "";
}

/**
 * Extract the bare, lower-cased email address from a From-style header.
 * Handles `"Name" <a@b.com>`, `Name <a@b.com>` and bare `a@b.com`.
 */
export function parseAddress(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";

  const angle = trimmed.match(/<([^<>]+)>/);
  const candidate = (angle?.[1] ?? trimmed).trim();
  const email = candidate.match(EMAIL_PATTERN);
  return (email?.[0] ?? candidate).trim().toLowerCase();
}

function decodeBase64Url(data: string): string {
  return Buffer.from(data, "base64url").toString("utf8");
}

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** Strip HTML tags/scripts/styles and decode the common entities. */
export function htmlToText(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|tr|h[1-6]|blockquote)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&mdash;/gi, "—")
    .replace(/&ndash;/gi, "–")
    .replace(/&rsquo;|&lsquo;/gi, "'")
    .replace(/&rdquo;|&ldquo;/gi, '"')
    .replace(/&hellip;/gi, "…")
    .replace(/&copy;/gi, "©")
    .replace(/&#x([0-9a-f]+);/gi, (_match, code: string) =>
      String.fromCodePoint(Number.parseInt(code, 16)),
    )
    .replace(/&#(\d+);/g, (_match, code: string) =>
      String.fromCodePoint(Number.parseInt(code, 10)),
    )
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#0?39;/gi, "'")
    // `&amp;` last so `&amp;lt;` decodes to `&lt;`, not `<`.
    .replace(/&amp;/gi, "&");
}

function isAttachmentPart(part: gmail_v1.Schema$MessagePart): boolean {
  return Boolean(part.filename && part.filename.trim());
}

/** True when any part (at any nesting depth) has a filename. */
export function hasAttachment(message: gmail_v1.Schema$Message): boolean {
  const walk = (part: gmail_v1.Schema$MessagePart | undefined): boolean => {
    if (!part) return false;
    if (isAttachmentPart(part)) return true;
    return (part.parts ?? []).some(walk);
  };
  return walk(message.payload);
}

function collectBodies(
  part: gmail_v1.Schema$MessagePart | undefined,
  mimeType: string,
  bodies: string[],
): void {
  if (!part || isAttachmentPart(part)) return;

  if (part.mimeType?.toLowerCase() === mimeType && part.body?.data) {
    const text = decodeBase64Url(part.body.data);
    if (text.trim()) bodies.push(text);
  }

  for (const child of part.parts ?? []) {
    collectBodies(child, mimeType, bodies);
  }
}

/**
 * Prefer `text/plain` parts anywhere in the tree; fall back to stripping
 * `text/html`. Whitespace is collapsed and the result is truncated.
 */
export function extractBodyText(
  message: gmail_v1.Schema$Message,
): string {
  const plain: string[] = [];
  collectBodies(message.payload, "text/plain", plain);
  if (plain.length > 0) {
    return collapseWhitespace(plain.join("\n")).slice(0, MAX_BODY_CHARS);
  }

  const html: string[] = [];
  collectBodies(message.payload, "text/html", html);
  if (html.length > 0) {
    return collapseWhitespace(htmlToText(html.join("\n"))).slice(
      0,
      MAX_BODY_CHARS,
    );
  }

  // A few mailers send a single part with no mimeType at all.
  if (message.payload?.body?.data && !message.payload.parts?.length) {
    return collapseWhitespace(
      decodeBase64Url(message.payload.body.data),
    ).slice(0, MAX_BODY_CHARS);
  }

  return "";
}

function parseReceivedAt(message: gmail_v1.Schema$Message): Date {
  if (message.internalDate) {
    const millis = Number(message.internalDate);
    if (Number.isFinite(millis) && millis > 0) return new Date(millis);
  }

  const dateHeader = getHeader(message, "date");
  const parsed = dateHeader ? new Date(dateHeader) : new Date(Number.NaN);
  if (!Number.isNaN(parsed.getTime())) return parsed;

  return new Date(0);
}

/** Convert a Gmail API message resource into the shared `EmailFacts` shape. */
export function toEmailFacts(message: gmail_v1.Schema$Message): EmailFacts {
  const from = getHeader(message, "from");

  return {
    gmailId: message.id ?? "",
    threadId: message.threadId ?? "",
    from,
    fromAddress: parseAddress(from),
    to: getHeader(message, "to"),
    subject: getHeader(message, "subject"),
    snippet: message.snippet ?? "",
    bodyText: extractBodyText(message),
    labelIds: message.labelIds ?? [],
    hasAttachment: hasAttachment(message),
    receivedAt: parseReceivedAt(message),
  };
}
