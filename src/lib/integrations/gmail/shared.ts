import type { gmail_v1 } from "googleapis";

import type { GoogleServices } from "@/lib/integrations/google-services";
import { getMessageResource, listMessageAttachments } from "@/lib/google/gmail";
import { getHeader, toEmailFacts } from "@/lib/google/parse-message";
import type {
  FieldSpec,
  StepContext,
  TriggerEvent,
} from "@/lib/workflow/types";

const USER_ID = "me";

/** Trigger types that fire for newly arrived mail (dispatch fans them out). */
export const NEW_EMAIL_TRIGGER_TYPES = [
  "gmail.new_email",
  "gmail.new_email_matching_search",
  "gmail.new_attachment",
] as const;

/** True for the new-mail trigger family (used by the loop guards). */
export function isNewEmailTriggerType(type: string | undefined): boolean {
  return (NEW_EMAIL_TRIGGER_TYPES as readonly string[]).includes(type ?? "");
}

/** Output of every Gmail trigger: one message, hydrated at run time. */
export type GmailMessageOutput = {
  gmailId: string;
  threadId: string;
  /** Raw From header, e.g. `"Jane Doe" <jane@acme.com>`. */
  from: string;
  fromAddress: string;
  fromName: string;
  to: string;
  subject: string;
  snippet: string;
  /** Plain-text body, truncated to 4000 chars. Untrusted third-party text. */
  body: string;
  receivedAt: string;
  /** Label display names (ids resolved via `labels.list`). */
  labels: string[];
  hasAttachment: boolean;
  attachmentNames: string[];
  /** True when the message carries mailpilot's own `X-Mailpilot: 1` header. */
  sentByMailpilot: boolean;
  /** True when the message has a List-Unsubscribe header. */
  hasUnsubscribe: boolean;
};

/** Shared output fields for all Gmail triggers (kept in sync with the type). */
export const GMAIL_MESSAGE_OUTPUT_FIELDS: FieldSpec[] = [
  { name: "gmailId", type: "string", description: "Gmail message id", required: true },
  { name: "threadId", type: "string", description: "Gmail thread id", required: true },
  { name: "from", type: "string", description: "Raw From header, e.g. `Jane <jane@acme.com>`", required: true, untrusted: true },
  { name: "fromAddress", type: "string", description: "Lower-cased sender email address", required: true },
  { name: "fromName", type: "string", description: "Sender display name, or an empty string", required: true, untrusted: true },
  { name: "to", type: "string", description: "Raw To header", required: true },
  { name: "subject", type: "string", description: "Subject line", required: true, untrusted: true },
  { name: "snippet", type: "string", description: "Gmail's short preview snippet", required: true, untrusted: true },
  {
    name: "body",
    type: "string",
    description: "Plain-text body, truncated to 4000 characters",
    required: true,
    untrusted: true,
  },
  { name: "receivedAt", type: "datetime", description: "When Gmail received the message (ISO 8601)", required: true },
  { name: "labels", type: "string[]", description: "Label names on the message (not ids)", required: true },
  { name: "hasAttachment", type: "boolean", description: "True when any part has a filename", required: true },
  { name: "attachmentNames", type: "string[]", description: "Filenames of every attachment", required: true, untrusted: true },
  {
    name: "sentByMailpilot",
    type: "boolean",
    description: "True when mailpilot sent this message (X-Mailpilot header)",
    required: true,
  },
  {
    name: "hasUnsubscribe",
    type: "boolean",
    description: "True when the message has a List-Unsubscribe header",
    required: true,
  },
];

/** Read the Google clients for this run. */
export async function googleServicesFrom(
  ctx: StepContext,
): Promise<GoogleServices> {
  return ctx.get<GoogleServices>("google");
}

/** `"Jane Doe" <jane@acme.com>` → `Jane Doe`; a bare address → `""`. */
export function parseFromName(fromHeader: string): string {
  const match = fromHeader
    .trim()
    .match(/^(?:"([^"]*)"|([^<]*?))\s*<[^<>]+>\s*$/);
  if (!match) return "";
  return (match[1] ?? match[2] ?? "").trim();
}

/** Resolve label ids to display names. Unknown ids are dropped (never leaked). */
export async function labelNamesById(
  gmail: gmail_v1.Gmail,
): Promise<Map<string, string>> {
  const res = await gmail.users.labels.list({ userId: USER_ID });
  const names = new Map<string, string>();
  for (const label of res.data.labels ?? []) {
    if (label.id && label.name) names.set(label.id, label.name);
  }
  return names;
}

/** Convert one full Gmail message into the trigger output shape. */
export async function toGmailMessageOutput(
  gmail: gmail_v1.Gmail,
  message: gmail_v1.Schema$Message,
  labels?: Map<string, string>,
): Promise<GmailMessageOutput> {
  const facts = toEmailFacts(message);
  const names = labels ?? (await labelNamesById(gmail));

  return {
    gmailId: facts.gmailId,
    threadId: facts.threadId,
    from: facts.from,
    fromAddress: facts.fromAddress,
    fromName: parseFromName(facts.from),
    to: facts.to,
    subject: facts.subject,
    snippet: facts.snippet,
    body: facts.bodyText,
    receivedAt: facts.receivedAt.toISOString(),
    labels: facts.labelIds
      .map((id) => names.get(id))
      .filter((name): name is string => typeof name === "string"),
    hasAttachment: facts.hasAttachment,
    attachmentNames: listMessageAttachments(message).map(
      (attachment) => attachment.filename,
    ),
    sentByMailpilot: isSentByMailpilot(message),
    hasUnsubscribe: getHeader(message, "list-unsubscribe").trim().length > 0,
  };
}

/** Cheap check used by hydrate and the dispatcher's loop guard. */
export function isSentByMailpilot(
  message: gmail_v1.Schema$Message,
): boolean {
  return getHeader(message, "x-mailpilot").trim() === "1";
}

/** Fetch a message fresh and convert it to the trigger output shape. */
export async function loadGmailMessageOutput(
  gmail: gmail_v1.Gmail,
  gmailId: string,
): Promise<GmailMessageOutput> {
  const message = await getMessageResource(gmail, gmailId, "full");
  return toGmailMessageOutput(gmail, message);
}

/** Read the message id from a trigger event ref, with a clear error. */
export function gmailIdFromEvent(event: TriggerEvent): string {
  const value = event.ref.gmailId;
  if (typeof value !== "string" || value.length === 0) {
    throw new Error("Gmail trigger event is missing the `gmailId` ref");
  }
  return value;
}

/** Build a `TriggerEvent` for a message without fetching it (sample lists). */
export function toGmailTriggerEvent(
  userId: string,
  triggerType: string,
  message: gmail_v1.Schema$Message,
): TriggerEvent | null {
  const gmailId = message.id;
  if (!gmailId) return null;

  const millis = Number(message.internalDate);
  const occurredAt = Number.isFinite(millis) && millis > 0
    ? new Date(millis).toISOString()
    : new Date(0).toISOString();

  return {
    userId,
    triggerType,
    eventId: gmailId,
    ref: { gmailId },
    occurredAt,
  };
}
