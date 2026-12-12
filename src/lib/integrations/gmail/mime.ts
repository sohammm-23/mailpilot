/**
 * RFC 2822 message builders for Gmail's `raw` field (base64url).
 *
 * Every outbound message carries `X-Mailpilot: 1`, which the Gmail sync uses to
 * avoid re-triggering automations on mailpilot's own output.
 */
import { parseAddress } from "@/lib/google/parse-message";

export const MAILPILOT_HEADER = "X-Mailpilot: 1";
export const MAX_FORWARD_ATTACHMENT_BYTES = 20 * 1024 * 1024;

const FORWARD_BOUNDARY = "mailpilot-forward-boundary";

/** Strip CR/LF from a header value so untrusted text cannot inject headers. */
export function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

/** Base64url (unpadded) is the encoding Gmail expects for `raw`. */
export function encodeRawMessage(raw: string): string {
  return Buffer.from(raw, "utf8").toString("base64url");
}

/**
 * Split a To/Cc header into bare addresses. Commas inside quoted display names
 * and angle brackets are ignored.
 */
export function parseAddressList(value: string): string[] {
  const parts: string[] = [];
  let current = "";
  let inQuotes = false;
  let angleDepth = 0;

  for (const char of value) {
    if (char === '"') {
      inQuotes = !inQuotes;
    } else if (!inQuotes && char === "<") {
      angleDepth += 1;
    } else if (!inQuotes && char === ">") {
      angleDepth = Math.max(0, angleDepth - 1);
    } else if (!inQuotes && angleDepth === 0 && char === ",") {
      parts.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  parts.push(current);

  const addresses: string[] = [];
  for (const part of parts) {
    const address = parseAddress(part);
    if (address) addresses.push(address);
  }
  return addresses;
}

export type TextMessageInput = {
  to: string[];
  cc?: string[];
  subject: string;
  body: string;
  inReplyTo?: string;
  references?: string;
  /** Extra headers, e.g. `Content-Type` overrides for forwarded mail. */
  extraHeaders?: string[];
};

/** Build a plain-text message and return its base64url `raw` value. */
export function buildTextRaw(message: TextMessageInput): string {
  const headers: string[] = [
    `To: ${message.to.map(sanitizeHeaderValue).join(", ")}`,
  ];
  if (message.cc && message.cc.length > 0) {
    headers.push(`Cc: ${message.cc.map(sanitizeHeaderValue).join(", ")}`);
  }
  headers.push(`Subject: ${sanitizeHeaderValue(message.subject)}`);
  headers.push("MIME-Version: 1.0");
  headers.push(MAILPILOT_HEADER);
  if (message.inReplyTo) {
    headers.push(`In-Reply-To: ${sanitizeHeaderValue(message.inReplyTo)}`);
  }
  if (message.references) {
    headers.push(`References: ${sanitizeHeaderValue(message.references)}`);
  }
  headers.push('Content-Type: text/plain; charset="UTF-8"');
  headers.push("Content-Transfer-Encoding: 8bit");
  headers.push(...(message.extraHeaders ?? []));

  const body = message.body.replace(/\r?\n/g, "\r\n");
  return encodeRawMessage(`${headers.join("\r\n")}\r\n\r\n${body}`);
}

export type ForwardAttachment = {
  filename: string;
  mimeType: string;
  /** Gmail's base64url-encoded attachment body. */
  dataBase64Url: string;
  size: number;
};

function base64Lines(base64: string): string {
  const lines: string[] = [];
  for (let index = 0; index < base64.length; index += 76) {
    lines.push(base64.slice(index, index + 76));
  }
  return lines.join("\r\n");
}

/** `Subject:` for a forward, adding `Fwd:` only once. */
export function buildForwardSubject(subject: string): string {
  const trimmed = subject.trim();
  return /^fwd:/i.test(trimmed) ? trimmed : `Fwd: ${trimmed}`;
}

export type ForwardBodyInput = {
  note?: string;
  from: string;
  date: string;
  subject: string;
  to: string;
  body: string;
};

/** Standard forwarded-message header block followed by the original text. */
export function buildForwardBody(input: ForwardBodyInput): string {
  const header = [
    "---------- Forwarded message ---------",
    `From: ${sanitizeHeaderValue(input.from)}`,
    `Date: ${sanitizeHeaderValue(input.date)}`,
    `Subject: ${sanitizeHeaderValue(input.subject)}`,
    `To: ${sanitizeHeaderValue(input.to)}`,
  ].join("\r\n");

  const note = input.note?.trim();
  const prefix = note ? `${note.replace(/\r?\n/g, "\r\n")}\r\n\r\n` : "";
  return `${prefix}${header}\r\n\r\n${input.body.replace(/\r?\n/g, "\r\n")}`;
}

/** Multi-part forward with the original body and optional attachments. */
export function buildForwardRaw(input: {
  to: string[];
  subject: string;
  body: string;
  attachments?: ForwardAttachment[];
}): string {
  const headers = [
    `To: ${input.to.map(sanitizeHeaderValue).join(", ")}`,
    `Subject: ${sanitizeHeaderValue(input.subject)}`,
    "MIME-Version: 1.0",
    MAILPILOT_HEADER,
    `Content-Type: multipart/mixed; boundary="${FORWARD_BOUNDARY}"`,
  ];

  const attachments = input.attachments ?? [];
  const parts: string[] = [];
  parts.push(
    `--${FORWARD_BOUNDARY}\r\n` +
      'Content-Type: text/plain; charset="UTF-8"\r\n' +
      "Content-Transfer-Encoding: 8bit\r\n\r\n" +
      input.body.replace(/\r?\n/g, "\r\n"),
  );

  for (const attachment of attachments) {
    const base64 = Buffer.from(attachment.dataBase64Url, "base64url").toString(
      "base64",
    );
    const filename = sanitizeHeaderValue(attachment.filename).replace(
      /"/g,
      "'",
    );
    parts.push(
      `--${FORWARD_BOUNDARY}\r\n` +
        `Content-Type: ${sanitizeHeaderValue(attachment.mimeType || "application/octet-stream")}; name="${filename}"\r\n` +
        `Content-Disposition: attachment; filename="${filename}"\r\n` +
        "Content-Transfer-Encoding: base64\r\n\r\n" +
        base64Lines(base64),
    );
  }

  const body = `${parts.join("\r\n")}\r\n--${FORWARD_BOUNDARY}--\r\n`;
  return encodeRawMessage(`${headers.join("\r\n")}\r\n\r\n${body}`);
}
