import type { gmail_v1 } from "googleapis";
import { z } from "zod";

import { listRecentMessageIds, getMessageResource } from "@/lib/google/gmail";
import { hasAttachment } from "@/lib/google/parse-message";
import type {
  Condition,
  FieldSpec,
  StepContext,
  TriggerDef,
  TriggerEvent,
} from "@/lib/workflow/types";

import {
  GMAIL_MESSAGE_OUTPUT_FIELDS,
  type GmailMessageOutput,
  gmailIdFromEvent,
  isSentByMailpilot,
  loadGmailMessageOutput,
  googleServicesFrom,
  toGmailTriggerEvent,
} from "./shared";

const USER_ID = "me";
/** Upper bound on messages scanned per dry-run sample. */
const MAX_SAMPLE_SCAN = 60;
/** How far back `findThreadsAwaitingReply` looks past the threshold. */
const REPLY_LOOKBACK_DAYS = 60;
const MAX_SENT_CANDIDATES = 100;
const MAX_THREADS_CHECKED = 25;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Loop guard precondition for the dispatcher: true when the message carries
 * mailpilot's own `X-Mailpilot: 1` header and should be ignored by new-email
 * triggers. Fetches metadata only (cheap); `hydrate` also exposes the flag on
 * the trigger output as `sentByMailpilot`.
 */
export async function isMailpilotMessageEvent(
  gmail: gmail_v1.Gmail,
  event: TriggerEvent,
): Promise<boolean> {
  const message = await getMessageResource(
    gmail,
    gmailIdFromEvent(event),
    "metadata",
    ["X-Mailpilot"],
  );
  return isSentByMailpilot(message);
}

// ---------------------------------------------------------------------------
// gmail.new_email
// ---------------------------------------------------------------------------

export const newEmailConfigSchema = z.object({
  from: z
    .string()
    .min(1)
    .optional()
    .describe("Sender address or fragment, e.g. `amazon.in` or `billing@x.com`"),
  subjectContains: z
    .string()
    .min(1)
    .optional()
    .describe("Text that must appear in the subject (case-insensitive)"),
  label: z
    .string()
    .min(1)
    .optional()
    .describe("Label name the message must have"),
  hasAttachment: z
    .boolean()
    .optional()
    .describe("True = must have an attachment, false = must not"),
});

export type NewEmailConfig = z.infer<typeof newEmailConfigSchema>;

const newEmailConfigFields: FieldSpec[] = [
  {
    name: "from",
    type: "string",
    description: "Sender address or fragment, e.g. `amazon.in` or `billing@x.com`",
  },
  {
    name: "subjectContains",
    type: "string",
    description: "Text that must appear in the subject (case-insensitive)",
  },
  { name: "label", type: "string", description: "Label name the message must have" },
  {
    name: "hasAttachment",
    type: "boolean",
    description: "True = must have an attachment, false = must not",
  },
];

/**
 * Turn a `new_email` config into filter conditions on the hydrated trigger
 * output. The event ref only carries `{ gmailId }`, so the dispatcher cannot
 * pre-filter before hydrating — it should apply these after `hydrate`, or let
 * the compiled workflow's `filter` step do it.
 *
 * `label` is intentionally a `contains` check on `{{trigger.labels}}` (an
 * array of names); the evaluator should treat array values as membership.
 */
export function configToFilterConditions(config: NewEmailConfig): Condition[] {
  const conditions: Condition[] = [];

  if (config.from) {
    conditions.push({
      left: "{{trigger.fromAddress}}",
      op: "contains",
      right: config.from.trim().toLowerCase(),
    });
  }
  if (config.subjectContains) {
    conditions.push({
      left: "{{trigger.subject}}",
      op: "contains",
      right: config.subjectContains,
    });
  }
  if (config.label) {
    conditions.push({
      left: "{{trigger.labels}}",
      op: "contains",
      right: config.label.trim(),
    });
  }
  if (typeof config.hasAttachment === "boolean") {
    conditions.push({
      left: "{{trigger.hasAttachment}}",
      op: config.hasAttachment ? "is_true" : "is_false",
    });
  }

  return conditions;
}

export const newEmailTrigger: TriggerDef<NewEmailConfig, GmailMessageOutput> = {
  type: "gmail.new_email",
  title: "New email arrives",
  description:
    "Starts when a new email arrives in the inbox (optionally from a sender, matching a subject, or carrying a label/attachment).",
  configSchema: newEmailConfigSchema,
  configFields: newEmailConfigFields,
  outputFields: GMAIL_MESSAGE_OUTPUT_FIELDS,
  examples: [
    "when I get an email from my landlord",
    "when an email with a PDF invoice arrives",
    "when an email labelled Clients comes in",
  ],
  // The event only carries the message id; config filters run on the hydrated
  // output (see configToFilterConditions).
  matches: () => true,
  hydrate: async (event, ctx) => {
    const { gmail } = await googleServicesFrom(ctx);
    return loadGmailMessageOutput(gmail, gmailIdFromEvent(event));
  },
  sample: (ctx, limit) => sampleRecentInbox(ctx, limit, newEmailTrigger.type),
};

// ---------------------------------------------------------------------------
// gmail.new_email_matching_search
// ---------------------------------------------------------------------------

export const searchConfigSchema = z.object({
  query: z
    .string()
    .min(1)
    .describe(
      "Gmail search syntax, e.g. `from:amazon.in subject:delivered` or `has:attachment filename:pdf`",
    ),
});

export type SearchConfig = z.infer<typeof searchConfigSchema>;

const searchConfigFields: FieldSpec[] = [
  {
    name: "query",
    type: "string",
    description:
      "Gmail search syntax, e.g. `from:amazon.in subject:delivered` or `has:attachment filename:pdf`",
    required: true,
  },
];

const SEARCH_MATCH_LIMIT = 100;

/**
 * Does `gmailId` match the Gmail search `query`?
 *
 * Gmail's API id is not searchable, so this lists the newest matches with
 * `users.messages.list({ q, maxResults })` and checks whether the id is among
 * them. Messages older than the newest `maxResults` matches can therefore be
 * missed; dispatch should keep that limit generous.
 */
export async function matchesSearchQuery(
  gmail: gmail_v1.Gmail,
  query: string,
  gmailId: string,
  maxResults = SEARCH_MATCH_LIMIT,
): Promise<boolean> {
  const trimmed = query.trim();
  if (!trimmed) return false;

  const res = await gmail.users.messages.list({
    userId: USER_ID,
    q: trimmed,
    maxResults,
    includeSpamTrash: false,
  });
  return (res.data.messages ?? []).some(
    (message) => message.id === gmailId,
  );
}

export const searchTrigger: TriggerDef<SearchConfig, GmailMessageOutput> = {
  type: "gmail.new_email_matching_search",
  title: "New email matching a Gmail search",
  description:
    "Starts when a new email matches a Gmail search query such as `from:amazon.in subject:delivered`.",
  configSchema: searchConfigSchema,
  configFields: searchConfigFields,
  outputFields: GMAIL_MESSAGE_OUTPUT_FIELDS,
  examples: [
    "when I get an email that matches from:amazon.in subject:delivered",
    "when any email with has:attachment filename:pdf arrives",
  ],
  // Matching needs the Gmail API (async), so it happens at dispatch time with
  // matchesSearchQuery(); this sync pre-check cannot inspect the ref.
  matches: () => true,
  hydrate: async (event, ctx) => {
    const { gmail } = await googleServicesFrom(ctx);
    return loadGmailMessageOutput(gmail, gmailIdFromEvent(event));
  },
  sample: (ctx, limit) => sampleRecentInbox(ctx, limit, searchTrigger.type),
};

// ---------------------------------------------------------------------------
// gmail.new_attachment
// ---------------------------------------------------------------------------

export const attachmentConfigSchema = z.object({
  filenameContains: z
    .string()
    .min(1)
    .optional()
    .describe("Filename fragment, e.g. `.pdf` or `invoice` (case-insensitive)"),
  mimeType: z
    .string()
    .min(1)
    .optional()
    .describe("Attachment MIME type fragment, e.g. `pdf` or `spreadsheet`"),
});

export type AttachmentConfig = z.infer<typeof attachmentConfigSchema>;

const attachmentConfigFields: FieldSpec[] = [
  {
    name: "filenameContains",
    type: "string",
    description: "Filename fragment, e.g. `.pdf` or `invoice` (case-insensitive)",
  },
  {
    name: "mimeType",
    type: "string",
    description: "Attachment MIME type fragment, e.g. `pdf` or `spreadsheet`",
  },
];

/**
 * Config check for `gmail.new_attachment`, for the dispatcher to call before
 * hydrating. The event ref has no attachment metadata, so this fetches the
 * message (full format). Matching is case-insensitive and substring-based.
 */
export async function attachmentMatches(
  gmail: gmail_v1.Gmail,
  gmailId: string,
  config: AttachmentConfig,
): Promise<boolean> {
  const message = await getMessageResource(gmail, gmailId, "full");
  if (!hasAttachment(message)) return false;

  const filenames: string[] = [];
  const mimeTypes: string[] = [];
  const walk = (part: gmail_v1.Schema$MessagePart | undefined): void => {
    if (!part) return;
    if (part.filename && part.filename.trim()) {
      filenames.push(part.filename.toLowerCase());
      mimeTypes.push((part.mimeType ?? "").toLowerCase());
    }
    for (const child of part.parts ?? []) walk(child);
  };
  walk(message.payload);

  if (config.filenameContains) {
    const needle = config.filenameContains.trim().toLowerCase();
    if (!filenames.some((name) => name.includes(needle))) return false;
  }
  if (config.mimeType) {
    const needle = config.mimeType.trim().toLowerCase();
    if (!mimeTypes.some((type) => type.includes(needle))) return false;
  }
  return true;
}

export const attachmentTrigger: TriggerDef<
  AttachmentConfig,
  GmailMessageOutput
> = {
  type: "gmail.new_attachment",
  title: "New email with an attachment",
  description:
    "Starts when a new email arrives with an attachment, optionally filtered by filename or MIME type.",
  configSchema: attachmentConfigSchema,
  configFields: attachmentConfigFields,
  outputFields: GMAIL_MESSAGE_OUTPUT_FIELDS,
  examples: [
    "when I get an email with a PDF attached",
    "when an invoice attachment arrives",
  ],
  // See attachmentMatches(): filtering needs the message, so dispatch checks it
  // after fetching (hydrate itself stays unfiltered).
  matches: () => true,
  hydrate: newEmailTrigger.hydrate,
  sample: async (ctx, limit) => {
    const { gmail } = await googleServicesFrom(ctx);
    const wanted = clampSampleLimit(limit);
    const scanLimit = Math.min(Math.max(wanted * 3, wanted), MAX_SAMPLE_SCAN);
    const ids = await listRecentMessageIds(gmail, scanLimit);

    const events: TriggerEvent[] = [];
    for (const id of ids) {
      if (events.length >= wanted) break;
      const message = await getMessageResource(gmail, id, "full");
      if (!hasAttachment(message)) continue;
      const event = toGmailTriggerEvent(
        ctx.userId,
        attachmentTrigger.type,
        message,
      );
      if (event) events.push(event);
    }
    return events;
  },
};

// ---------------------------------------------------------------------------
// gmail.no_reply_after
// ---------------------------------------------------------------------------

export const noReplyConfigSchema = z.object({
  days: z
    .number()
    .int()
    .min(1)
    .max(30)
    .describe("How many days to wait for a reply before firing"),
});

export type NoReplyConfig = z.infer<typeof noReplyConfigSchema>;

const noReplyConfigFields: FieldSpec[] = [
  {
    name: "days",
    type: "number",
    description: "How many days to wait for a reply before firing",
    required: true,
  },
];

/** One sent thread that has had no reply for at least `days` days. */
export type AwaitingReplyThread = {
  threadId: string;
  /** Id of the last (sent) message in the thread — the trigger's event ref. */
  gmailId: string;
  subject: string;
  /** ISO timestamp of the last sent message. */
  sentAt: string;
  waitingDays: number;
};

/**
 * Find threads where the user sent the last message and no reply has arrived
 * for at least `days` days. Scheduled event production (built later) calls this
 * and emits one `TriggerEvent` per result with `ref: { gmailId }`.
 *
 * Bounded on purpose: it scans at most 100 recent sent messages in the window
 * `[now - days - 60d, now - days]` and inspects at most 25 threads.
 */
export async function findThreadsAwaitingReply(
  gmail: gmail_v1.Gmail,
  days: number,
  now: Date,
): Promise<AwaitingReplyThread[]> {
  const threshold = new Date(now.getTime() - days * DAY_MS);

  const sent = await gmail.users.messages.list({
    userId: USER_ID,
    q: `in:sent older_than:${days}d newer_than:${days + REPLY_LOOKBACK_DAYS}d`,
    maxResults: MAX_SENT_CANDIDATES,
    includeSpamTrash: false,
  });

  const threadIds: string[] = [];
  for (const message of sent.data.messages ?? []) {
    if (message.threadId && !threadIds.includes(message.threadId)) {
      threadIds.push(message.threadId);
    }
  }

  const awaiting: AwaitingReplyThread[] = [];
  for (const threadId of threadIds.slice(0, MAX_THREADS_CHECKED)) {
    const res = await gmail.users.threads.get({
      userId: USER_ID,
      id: threadId,
      format: "metadata",
      metadataHeaders: ["From", "Subject", "Date"],
    });

    const messages = [...(res.data.messages ?? [])].sort(
      (a, b) => Number(a.internalDate ?? 0) - Number(b.internalDate ?? 0),
    );
    const last = messages[messages.length - 1];
    if (!last?.id) continue;

    // A reply (anything not sent by the user) ends the wait.
    if (!(last.labelIds ?? []).includes("SENT")) continue;

    const sentAtMillis = Number(last.internalDate ?? 0);
    if (!Number.isFinite(sentAtMillis) || sentAtMillis <= 0) continue;
    if (sentAtMillis > threshold.getTime()) continue;

    const subject =
      (last.payload?.headers ?? []).find(
        (header) => header.name?.toLowerCase() === "subject",
      )?.value ?? "";

    awaiting.push({
      threadId,
      gmailId: last.id,
      subject,
      sentAt: new Date(sentAtMillis).toISOString(),
      waitingDays: Math.floor(
        (now.getTime() - sentAtMillis) / DAY_MS,
      ),
    });
  }

  return awaiting.sort(
    (a, b) => new Date(b.sentAt).getTime() - new Date(a.sentAt).getTime(),
  );
}

export const noReplyTrigger: TriggerDef<NoReplyConfig, GmailMessageOutput> = {
  type: "gmail.no_reply_after",
  title: "No reply after N days",
  description:
    "Starts N days after you sent the last message in a thread and nobody has replied.",
  configSchema: noReplyConfigSchema,
  configFields: noReplyConfigFields,
  outputFields: GMAIL_MESSAGE_OUTPUT_FIELDS,
  examples: [
    "when I haven't got a reply to an email after 3 days",
    "remind me if a thread I sent gets no reply for a week",
  ],
  // Event production is a scheduled scan (findThreadsAwaitingReply); the ref
  // holds the last sent message id.
  matches: () => true,
  hydrate: async (event, ctx) => {
    const { gmail } = await googleServicesFrom(ctx);
    return loadGmailMessageOutput(gmail, gmailIdFromEvent(event));
  },
};

// ---------------------------------------------------------------------------

/** Recent INBOX messages as sample trigger events (newest first). */
async function sampleRecentInbox(
  ctx: StepContext,
  limit: number,
  triggerType: string,
): Promise<TriggerEvent[]> {
  const { gmail } = await googleServicesFrom(ctx);
  const ids = await listRecentMessageIds(gmail, clampSampleLimit(limit));

  const events: TriggerEvent[] = [];
  for (const id of ids) {
    const message = await getMessageResource(gmail, id, "metadata");
    const event = toGmailTriggerEvent(ctx.userId, triggerType, message);
    if (event) events.push(event);
  }
  return events;
}

function clampSampleLimit(limit: number): number {
  if (!Number.isFinite(limit)) return 10;
  return Math.min(Math.max(Math.trunc(limit), 1), 25);
}

export const gmailTriggers: TriggerDef[] = [
  newEmailTrigger,
  searchTrigger,
  attachmentTrigger,
  noReplyTrigger,
];
