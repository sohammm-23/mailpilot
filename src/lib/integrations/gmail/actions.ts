import type { gmail_v1 } from "googleapis";
import { z } from "zod";

import {
  GMAIL_LABEL_IDS,
  ensureLabelByName,
  getMessageResource,
  listMessageAttachments,
  modifyLabels,
} from "@/lib/google/gmail";
import { getHeader } from "@/lib/google/parse-message";
import type {
  ActionDef,
  FieldSpec,
  JsonObject,
  StepResult,
} from "@/lib/workflow/types";

import { googleServicesFrom } from "./shared";

const USER_ID = "me";
const IMPORTANT_LABEL_ID = "IMPORTANT";
const DEFAULT_SEARCH_MAX = 10;
const SEARCH_MAX_LIMIT = 20;

const gmailIdField: FieldSpec = {
  name: "gmailId",
  type: "string",
  description: "Gmail message id, usually `{{trigger.gmailId}}`",
  required: true,
};

const gmailIdSchema = z
  .string()
  .min(1)
  .describe("Gmail message id, usually `{{trigger.gmailId}}`");

/** Input shared by every label-style action. */
const gmailIdInputSchema = z.object({ gmailId: gmailIdSchema });
export type GmailIdInput = z.infer<typeof gmailIdInputSchema>;
type GmailIdOutput = { gmailId: string };

const gmailIdOutputFields: FieldSpec[] = [gmailIdField];

/**
 * Undo payload convention (plain JSON, persisted):
 *
 *   { noop: true }                                  nothing changed
 *   { gmailId, addLabelIds: [...], removeLabelIds: [...] }
 *
 * The id lists are the inverse of what the action did, so replaying them
 * restores the label set the message had before the action ran.
 */
export type LabelUndoPayload = JsonObject & {
  noop?: true;
  gmailId?: string;
  addLabelIds?: string[];
  removeLabelIds?: string[];
  labelId?: string;
  labelWasCreated?: boolean;
};

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function requiredGmailId(payload: JsonObject): string {
  const gmailId = payload.gmailId;
  if (typeof gmailId !== "string" || gmailId.length === 0) {
    throw new Error("Undo payload is missing the Gmail message id");
  }
  return gmailId;
}

/** Apply the inverse label change described by a persisted undo payload. */
async function undoLabelChanges(
  payload: JsonObject,
  gmail: gmail_v1.Gmail,
): Promise<void> {
  if (payload.noop === true) return;
  await modifyLabels(gmail, requiredGmailId(payload), {
    add: stringArray(payload.addLabelIds),
    remove: stringArray(payload.removeLabelIds),
  });
}

async function currentLabelIds(
  gmail: gmail_v1.Gmail,
  gmailId: string,
): Promise<string[]> {
  const message = await getMessageResource(gmail, gmailId, "metadata");
  return message.labelIds ?? [];
}

/** Current user label id for `name` (case-insensitive), or null. */
async function findUserLabelId(
  gmail: gmail_v1.Gmail,
  name: string,
): Promise<string | null> {
  const trimmed = name.trim();
  const res = await gmail.users.labels.list({ userId: USER_ID });
  const match = (res.data.labels ?? []).find(
    (label) =>
      label.type !== "system" &&
      label.name?.toLowerCase() === trimmed.toLowerCase(),
  );
  return match?.id ?? null;
}

function isNotFound(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const candidate = error as {
    code?: unknown;
    status?: unknown;
    response?: { status?: unknown };
  };
  return [candidate.code, candidate.status, candidate.response?.status].some(
    (value) => Number(value) === 404,
  );
}

// ---------------------------------------------------------------------------
// Simple label toggles
// ---------------------------------------------------------------------------

type ToggleSpec = {
  type: string;
  title: string;
  description: string;
  add?: string[];
  remove?: string[];
  /** Skip when this label id is present (`present`) or absent (`absent`). */
  skip: { labelId: string; when: "present" | "absent" };
  summary: string;
  noopSummary: string;
  examples: string[];
};

function buildToggleAction(
  spec: ToggleSpec,
): ActionDef<GmailIdInput, GmailIdOutput> {
  return {
    type: spec.type,
    title: spec.title,
    description: spec.description,
    inputSchema: gmailIdInputSchema,
    inputFields: [gmailIdField],
    outputFields: gmailIdOutputFields,
    sideEffect: true,
    undoable: true,
    examples: spec.examples,
    async execute(input, ctx): Promise<StepResult<GmailIdOutput>> {
      const { gmail } = await googleServicesFrom(ctx);
      const labelIds = await currentLabelIds(gmail, input.gmailId);
      const present = labelIds.includes(spec.skip.labelId);
      const shouldSkip =
        spec.skip.when === "present" ? present : !present;

      if (shouldSkip) {
        return {
          output: { gmailId: input.gmailId },
          summary: spec.noopSummary,
          undoPayload: { noop: true },
        };
      }

      await modifyLabels(gmail, input.gmailId, {
        add: spec.add ?? [],
        remove: spec.remove ?? [],
      });

      return {
        output: { gmailId: input.gmailId },
        summary: spec.summary,
        undoPayload: {
          gmailId: input.gmailId,
          addLabelIds: spec.remove ?? [],
          removeLabelIds: spec.add ?? [],
        },
      };
    },
    async undo(payload, ctx) {
      const { gmail } = await googleServicesFrom(ctx);
      await undoLabelChanges(payload, gmail);
    },
  };
}

export const starAction = buildToggleAction({
  type: "gmail.star",
  title: "Star an email",
  description: "Adds the star to a message. Undo removes it.",
  add: [GMAIL_LABEL_IDS.STARRED],
  skip: { labelId: GMAIL_LABEL_IDS.STARRED, when: "present" },
  summary: "starred the email",
  noopSummary: "email was already starred",
  examples: ["star important emails"],
});

export const unstarAction = buildToggleAction({
  type: "gmail.unstar",
  title: "Unstar an email",
  description: "Removes the star from a message. Undo puts it back.",
  remove: [GMAIL_LABEL_IDS.STARRED],
  skip: { labelId: GMAIL_LABEL_IDS.STARRED, when: "absent" },
  summary: "unstarred the email",
  noopSummary: "email was not starred",
  examples: ["unstar resolved emails"],
});

export const markReadAction = buildToggleAction({
  type: "gmail.mark_read",
  title: "Mark an email as read",
  description: "Removes the unread marker. Undo marks it unread again.",
  remove: [GMAIL_LABEL_IDS.UNREAD],
  skip: { labelId: GMAIL_LABEL_IDS.UNREAD, when: "absent" },
  summary: "marked the email as read",
  noopSummary: "email was already read",
  examples: ["mark processed emails as read"],
});

export const markUnreadAction = buildToggleAction({
  type: "gmail.mark_unread",
  title: "Mark an email as unread",
  description: "Adds the unread marker. Undo marks it read again.",
  add: [GMAIL_LABEL_IDS.UNREAD],
  skip: { labelId: GMAIL_LABEL_IDS.UNREAD, when: "present" },
  summary: "marked the email as unread",
  noopSummary: "email was already unread",
  examples: ["mark emails that need attention as unread"],
});

export const archiveAction = buildToggleAction({
  type: "gmail.archive",
  title: "Archive an email",
  description:
    "Removes the message from the inbox (keeps all its labels). Undo moves it back to the inbox.",
  remove: [GMAIL_LABEL_IDS.INBOX],
  skip: { labelId: GMAIL_LABEL_IDS.INBOX, when: "absent" },
  summary: "archived the email",
  noopSummary: "email was already archived",
  examples: ["archive newsletters after reading"],
});

export const moveToInboxAction = buildToggleAction({
  type: "gmail.move_to_inbox",
  title: "Move an email to the inbox",
  description: "Adds the inbox label back to a message. Undo archives it again.",
  add: [GMAIL_LABEL_IDS.INBOX],
  skip: { labelId: GMAIL_LABEL_IDS.INBOX, when: "present" },
  summary: "moved the email to the inbox",
  noopSummary: "email was already in the inbox",
  examples: ["move emails from my boss back to the inbox"],
});

export const markImportantAction = buildToggleAction({
  type: "gmail.mark_important",
  title: "Mark an email as important",
  description: "Adds Gmail's important marker. Undo removes it.",
  add: [IMPORTANT_LABEL_ID],
  skip: { labelId: IMPORTANT_LABEL_ID, when: "present" },
  summary: "marked the email as important",
  noopSummary: "email was already marked important",
  examples: ["mark emails from my manager as important"],
});

// ---------------------------------------------------------------------------
// add_label / remove_label
// ---------------------------------------------------------------------------

export const addLabelInputSchema = z.object({
  gmailId: gmailIdSchema,
  label: z
    .string()
    .min(1)
    .describe("Label name to add, e.g. `Expenses`. Created if missing."),
});
export type AddLabelInput = z.infer<typeof addLabelInputSchema>;

export const addLabelAction: ActionDef<AddLabelInput, GmailIdOutput> = {
  type: "gmail.add_label",
  title: "Add a label to an email",
  description:
    "Adds a Gmail label by name, creating the label if it does not exist. Undo detaches the label from this message (never deletes the label).",
  inputSchema: addLabelInputSchema,
  inputFields: [
    gmailIdField,
    {
      name: "label",
      type: "string",
      description: "Label name to add, e.g. `Expenses`. Created if missing.",
      required: true,
      literalOnly: true,
    },
  ],
  outputFields: gmailIdOutputFields,
  sideEffect: true,
  undoable: true,
  examples: ["label receipts as Expenses"],
  async execute(input, ctx): Promise<StepResult<GmailIdOutput>> {
    const { gmail } = await googleServicesFrom(ctx);
    const name = input.label.trim();
    const labelIds = await currentLabelIds(gmail, input.gmailId);

    const existingId = await findUserLabelId(gmail, name);
    const labelId = existingId ?? (await ensureLabelByName(gmail, name));

    if (labelIds.includes(labelId)) {
      return {
        output: { gmailId: input.gmailId },
        summary: `email already had label "${name}"`,
        undoPayload: { noop: true },
      };
    }

    await modifyLabels(gmail, input.gmailId, { add: [labelId] });
    return {
      output: { gmailId: input.gmailId },
      summary: `added label "${name}"`,
      undoPayload: {
        gmailId: input.gmailId,
        removeLabelIds: [labelId],
        labelId,
        labelWasCreated: existingId === null,
      },
    };
  },
  async undo(payload, ctx) {
    const { gmail } = await googleServicesFrom(ctx);
    // Only detach the label; the user's label is never deleted.
    await undoLabelChanges(payload, gmail);
  },
};

export const removeLabelInputSchema = z.object({
  gmailId: gmailIdSchema,
  label: z.string().min(1).describe("Label name to remove, e.g. `Expenses`"),
});
export type RemoveLabelInput = z.infer<typeof removeLabelInputSchema>;

export const removeLabelAction: ActionDef<RemoveLabelInput, GmailIdOutput> = {
  type: "gmail.remove_label",
  title: "Remove a label from an email",
  description:
    "Detaches a Gmail label (by name) from a message. The label itself is never deleted. Undo re-attaches it.",
  inputSchema: removeLabelInputSchema,
  inputFields: [
    gmailIdField,
    {
      name: "label",
      type: "string",
      description: "Label name to remove, e.g. `Expenses`",
      required: true,
      literalOnly: true,
    },
  ],
  outputFields: gmailIdOutputFields,
  sideEffect: true,
  undoable: true,
  examples: ["remove the Clients label once a project ends"],
  async execute(input, ctx): Promise<StepResult<GmailIdOutput>> {
    const { gmail } = await googleServicesFrom(ctx);
    const name = input.label.trim();
    const labelId = await findUserLabelId(gmail, name);

    if (!labelId) {
      return {
        output: { gmailId: input.gmailId },
        summary: `label "${name}" does not exist`,
        undoPayload: { noop: true },
      };
    }

    const labelIds = await currentLabelIds(gmail, input.gmailId);
    if (!labelIds.includes(labelId)) {
      return {
        output: { gmailId: input.gmailId },
        summary: `email did not have label "${name}"`,
        undoPayload: { noop: true },
      };
    }

    await modifyLabels(gmail, input.gmailId, { remove: [labelId] });
    return {
      output: { gmailId: input.gmailId },
      summary: `removed label "${name}"`,
      undoPayload: {
        gmailId: input.gmailId,
        addLabelIds: [labelId],
        labelId,
      },
    };
  },
  async undo(payload, ctx) {
    const { gmail } = await googleServicesFrom(ctx);
    await undoLabelChanges(payload, gmail);
  },
};

// ---------------------------------------------------------------------------
// create_draft_reply
// ---------------------------------------------------------------------------

export const createDraftReplyInputSchema = z.object({
  gmailId: gmailIdSchema,
  body: z.string().min(1).max(10000).describe("Plain-text reply body"),
});
export type CreateDraftReplyInput = z.infer<
  typeof createDraftReplyInputSchema
>;

export type DraftReply = {
  /** base64url-encoded RFC 2822 message, ready for `drafts.create`. */
  raw: string;
  threadId: string;
  to: string;
  subject: string;
};

/** Strip CR/LF from a header value so untrusted text cannot inject headers. */
function headerValue(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

/**
 * Build a reply draft for `message`: correct recipients, `Re:` subject,
 * `In-Reply-To` / `References` headers, and the drafts.create wire shape.
 */
export function buildDraftReply(
  message: gmail_v1.Schema$Message,
  body: string,
): DraftReply {
  const from = getHeader(message, "reply-to") || getHeader(message, "from");
  const originalSubject = getHeader(message, "subject");
  const subject = /^re:/i.test(originalSubject.trim())
    ? originalSubject.trim()
    : `Re: ${originalSubject}`;
  const messageId = getHeader(message, "message-id").trim();
  const references = getHeader(message, "references").trim();

  const headers = [
    `To: ${headerValue(from)}`,
    `Subject: ${headerValue(subject)}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: 8bit",
  ];
  if (messageId) {
    headers.push(`In-Reply-To: ${headerValue(messageId)}`);
    const fullReferences = references
      ? `${references} ${messageId}`
      : messageId;
    headers.push(`References: ${headerValue(fullReferences)}`);
  }

  const normalizedBody = body.replace(/\r?\n/g, "\r\n");
  const raw = `${headers.join("\r\n")}\r\n\r\n${normalizedBody}`;

  return {
    raw: Buffer.from(raw, "utf8").toString("base64url"),
    threadId: message.threadId ?? "",
    to: from,
    subject,
  };
}

const draftOutputFields: FieldSpec[] = [
  { name: "draftId", type: "string", description: "Created Gmail draft id", required: true },
  gmailIdField,
  { name: "to", type: "string", description: "Reply recipient (Reply-To, else From)", required: true },
  { name: "subject", type: "string", description: "Draft subject, prefixed with `Re:` if needed", required: true },
];

export const createDraftReplyAction: ActionDef<
  CreateDraftReplyInput,
  { draftId: string; gmailId: string; to: string; subject: string }
> = {
  type: "gmail.create_draft_reply",
  title: "Create a draft reply",
  description:
    "Creates a reply draft in the same thread (never sends it). Undo deletes the draft.",
  inputSchema: createDraftReplyInputSchema,
  inputFields: [
    gmailIdField,
    {
      name: "body",
      type: "string",
      description: "Plain-text reply body",
      required: true,
    },
  ],
  outputFields: draftOutputFields,
  sideEffect: true,
  undoable: true,
  examples: ["draft a polite reply to recruiter emails"],
  async execute(input, ctx) {
    const { gmail } = await googleServicesFrom(ctx);
    const message = await getMessageResource(gmail, input.gmailId, "metadata", [
      "From",
      "Reply-To",
      "Subject",
      "Message-ID",
      "References",
    ]);
    const reply = buildDraftReply(message, input.body);

    const res = await gmail.users.drafts.create({
      userId: USER_ID,
      requestBody: {
        message: {
          raw: reply.raw,
          ...(reply.threadId ? { threadId: reply.threadId } : {}),
        },
      },
    });

    const draftId = res.data.id;
    if (!draftId) {
      throw new Error("Gmail draft create response did not include an id");
    }

    return {
      output: {
        draftId,
        gmailId: input.gmailId,
        to: reply.to,
        subject: reply.subject,
      },
      summary: `created a draft reply to "${reply.subject}"`,
      undoPayload: { draftId },
    };
  },
  async undo(payload, ctx) {
    const { gmail } = await googleServicesFrom(ctx);
    const draftId = payload.draftId;
    if (typeof draftId !== "string" || draftId.length === 0) {
      throw new Error("Undo payload is missing the Gmail draft id");
    }
    try {
      await gmail.users.drafts.delete({ userId: USER_ID, id: draftId });
    } catch (error) {
      // Already deleted (e.g. by the user in Gmail) — undo is complete.
      if (!isNotFound(error)) throw error;
    }
  },
};

// ---------------------------------------------------------------------------
// get_attachments
// ---------------------------------------------------------------------------

export const getAttachmentsInputSchema = z.object({ gmailId: gmailIdSchema });
export type GetAttachmentsInput = z.infer<typeof getAttachmentsInputSchema>;

export type AttachmentSummary = {
  filename: string;
  mimeType: string;
  size: number;
};

export const getAttachmentsAction: ActionDef<
  GetAttachmentsInput,
  { attachments: AttachmentSummary[] }
> = {
  type: "gmail.get_attachments",
  title: "List attachments on an email",
  description:
    "Lists the attachment filenames, MIME types and sizes on a message (does not download them).",
  inputSchema: getAttachmentsInputSchema,
  inputFields: [gmailIdField],
  outputFields: [
    {
      name: "attachments",
      type: "object[]",
      description: "One item per attachment: { filename, mimeType, size }",
      required: true,
    },
  ],
  sideEffect: false,
  undoable: false,
  examples: ["list the attachments on an invoice email"],
  async execute(input, ctx) {
    const { gmail } = await googleServicesFrom(ctx);
    const message = await getMessageResource(gmail, input.gmailId, "full");
    const attachments = listMessageAttachments(message).map((attachment) => ({
      filename: attachment.filename,
      mimeType: attachment.mimeType,
      size: attachment.size,
    }));

    return {
      output: { attachments },
      summary:
        attachments.length === 0
          ? "the email has no attachments"
          : `found ${attachments.length} ${
              attachments.length === 1 ? "attachment" : "attachments"
            }`,
    };
  },
};

// ---------------------------------------------------------------------------
// search
// ---------------------------------------------------------------------------

export const searchActionInputSchema = z.object({
  query: z
    .string()
    .min(1)
    .describe("Gmail search syntax, e.g. `from:amazon.in subject:delivered`"),
  max: z
    .number()
    .int()
    .min(1)
    .max(SEARCH_MAX_LIMIT)
    .optional()
    .describe(`How many messages to return (1-${SEARCH_MAX_LIMIT}, default ${DEFAULT_SEARCH_MAX})`),
});
export type SearchActionInput = z.infer<typeof searchActionInputSchema>;

export type SearchMessage = {
  gmailId: string;
  from: string;
  subject: string;
  receivedAt: string;
  snippet: string;
};

export const searchAction: ActionDef<
  SearchActionInput,
  { messages: SearchMessage[] }
> = {
  type: "gmail.search",
  title: "Search Gmail",
  description:
    "Runs a Gmail search and returns matching message headers and snippets (useful for digests).",
  inputSchema: searchActionInputSchema,
  inputFields: [
    {
      name: "query",
      type: "string",
      description: "Gmail search syntax, e.g. `from:amazon.in subject:delivered`",
      required: true,
    },
    {
      name: "max",
      type: "number",
      description: `How many messages to return (1-${SEARCH_MAX_LIMIT}, default ${DEFAULT_SEARCH_MAX})`,
    },
  ],
  outputFields: [
    {
      name: "messages",
      type: "object[]",
      description: "Matches: { gmailId, from, subject, receivedAt, snippet }",
      required: true,
    },
  ],
  sideEffect: false,
  undoable: false,
  examples: ["summarise my unread emails from today", "list recent invoices"],
  async execute(input, ctx) {
    const { gmail } = await googleServicesFrom(ctx);
    const max = input.max ?? DEFAULT_SEARCH_MAX;

    const list = await gmail.users.messages.list({
      userId: USER_ID,
      q: input.query,
      maxResults: max,
      includeSpamTrash: false,
    });

    const messages: SearchMessage[] = [];
    for (const candidate of list.data.messages ?? []) {
      if (!candidate.id) continue;
      const message = await getMessageResource(gmail, candidate.id, "metadata", [
        "From",
        "Subject",
        "Date",
      ]);
      const millis = Number(message.internalDate);
      const receivedAt =
        Number.isFinite(millis) && millis > 0
          ? new Date(millis).toISOString()
          : (() => {
              const parsed = new Date(getHeader(message, "date"));
              return Number.isNaN(parsed.getTime())
                ? new Date(0).toISOString()
                : parsed.toISOString();
            })();

      messages.push({
        gmailId: message.id ?? candidate.id,
        from: getHeader(message, "from"),
        subject: getHeader(message, "subject"),
        receivedAt,
        snippet: message.snippet ?? "",
      });
    }

    return {
      output: { messages },
      summary:
        messages.length === 0
          ? "no messages matched the search"
          : `found ${messages.length} ${
              messages.length === 1 ? "message" : "messages"
            }`,
    };
  },
};

export const gmailActions: ActionDef[] = [
  starAction,
  unstarAction,
  markReadAction,
  markUnreadAction,
  archiveAction,
  moveToInboxAction,
  addLabelAction,
  removeLabelAction,
  markImportantAction,
  createDraftReplyAction,
  getAttachmentsAction,
  searchAction,
];
