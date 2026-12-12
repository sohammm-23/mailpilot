/**
 * Gmail sending actions: send_email, reply and forward.
 *
 * Safeguards (all enforced here, not only in the compiler):
 * - recipients are typed literals and strictly validated;
 * - at most `DAILY_SEND_LIMIT` emails per rolling 24h (counted from action_log);
 * - a 60-second default "unsend" window: a draft is created and a pg-boss job
 *   sends it later, so undo can still cancel it;
 * - a new-email automation may not send to the connected account (loop guard);
 * - `logParams` keeps bodies and subjects out of `action_log`.
 */
import type { gmail_v1 } from "googleapis";
import { z } from "zod";

import {
  getMessageResource,
  listMessageAttachments,
} from "@/lib/google/gmail";
import {
  extractBodyText,
  getHeader,
  parseAddress,
} from "@/lib/google/parse-message";
import type {
  ActionDef,
  FieldSpec,
  JsonObject,
  StepContext,
  StepResult,
} from "@/lib/workflow/types";

import {
  MAX_FORWARD_ATTACHMENT_BYTES,
  type ForwardAttachment,
  buildForwardBody,
  buildForwardRaw,
  buildForwardSubject,
  buildTextRaw,
  parseAddressList,
} from "./mime";
import { buildDraftReply } from "./reply";
import { cancelDelayedSend, enqueueDelayedSend } from "./send-queue";
import {
  googleServicesFrom,
  isNewEmailTriggerType,
} from "./shared";
import {
  DAILY_SEND_LIMIT,
  DAILY_SEND_LIMIT_MESSAGE,
  countSendsInLastDay,
  getConnectedEmail,
  readSentMessageId,
} from "./store";

const USER_ID = "me";

// ---------------------------------------------------------------------------
// Shared input pieces
// ---------------------------------------------------------------------------

/**
 * Strict recipient validation. Rejecting `{{` here is defence in depth: the
 * compiler also marks these fields `literalOnly`, but a hand-written or
 * migrated workflow must never route data to an address taken from an email.
 */
const recipientSchema = z
  .string()
  .trim()
  .max(254)
  .refine(
    (value) => !value.includes("{{") && !value.includes("}}"),
    "Recipients must be typed addresses, never templates",
  )
  .pipe(z.email());

const recipientsSchema = z.array(recipientSchema).min(1).max(5);

const sendAfterSecondsSchema = z
  .number()
  .int()
  .min(0)
  .max(300)
  .default(60)
  .describe(
    "Seconds to wait before sending (0 sends immediately). Default 60 — the undo window.",
  );

const sendAfterSecondsField: FieldSpec = {
  name: "sendAfterSeconds",
  type: "number",
  description:
    "Seconds to wait before sending (0–300, default 60). Undo works while the draft is still waiting.",
};

const toField: FieldSpec = {
  name: "to",
  type: "string[]",
  description:
    "1–5 recipient addresses you type yourself. Never taken from an email (templates are rejected).",
  required: true,
  literalOnly: true,
};

const ccField: FieldSpec = {
  name: "cc",
  type: "string[]",
  description:
    "Up to 5 Cc addresses you type yourself. Never taken from an email.",
  literalOnly: true,
};

const sendOutputFields: FieldSpec[] = [
  {
    name: "sent",
    type: "boolean",
    description: "True once Gmail accepted the message",
    required: true,
  },
  {
    name: "draftId",
    type: "string",
    description: "Draft id while the message is still inside its undo window",
  },
  {
    name: "messageId",
    type: "string",
    description: "Gmail id of the sent message",
  },
  {
    name: "recipientCount",
    type: "number",
    description: "How many To recipients the message has",
    required: true,
  },
];

export type SendOutput = {
  sent: boolean;
  draftId?: string;
  messageId?: string;
  recipientCount: number;
};

// ---------------------------------------------------------------------------
// Safeguards
// ---------------------------------------------------------------------------

/**
 * Safeguard B (daily cap) and D (loop guard). Throws before any draft or send
 * is created, so a failed run never leaves state behind.
 */
export async function enforceSendSafeguards(
  ctx: StepContext,
  recipients: string[],
): Promise<void> {
  const sentInWindow = await countSendsInLastDay(ctx.userId, ctx.now());
  if (sentInWindow >= DAILY_SEND_LIMIT) {
    throw new Error(DAILY_SEND_LIMIT_MESSAGE);
  }

  if (isNewEmailTriggerType(ctx.triggerType)) {
    const ownAddress = await getConnectedEmail(ctx.userId);
    if (
      ownAddress &&
      recipients.some((recipient) => parseAddress(recipient) === ownAddress)
    ) {
      throw new Error(
        "Refusing to send to your own address from a new-email automation: it would re-trigger itself",
      );
    }
  }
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

async function deleteDraftIfPresent(
  gmail: gmail_v1.Gmail,
  draftId: string,
): Promise<void> {
  try {
    await gmail.users.drafts.delete({ userId: USER_ID, id: draftId });
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

type DeliverArgs = {
  gmail: gmail_v1.Gmail;
  ctx: StepContext;
  raw: string;
  to: string[];
  recipientCount: number;
  sendAfterSeconds: number;
  threadId?: string;
  /** Human description for the summary, e.g. "the email" / "a reply". */
  description: string;
};

/**
 * Safeguard C: immediate send (`0`) or draft + delayed `gmail-send-draft` job.
 * The returned undo payload lets undo cancel the job and delete the draft.
 */
export async function deliverEmail({
  gmail,
  ctx,
  raw,
  to,
  recipientCount,
  sendAfterSeconds,
  threadId,
  description,
}: DeliverArgs): Promise<StepResult<SendOutput>> {
  if (sendAfterSeconds === 0) {
    const res = await gmail.users.messages.send({
      userId: USER_ID,
      requestBody: { raw, ...(threadId ? { threadId } : {}) },
    });
    const messageId = res.data.id ?? undefined;
    return {
      output: { sent: true, messageId, recipientCount },
      summary: `sent ${description} to ${plural(recipientCount, "recipient")}`,
      // An immediate send cannot be undone.
      undoPayload: { sent: true, ...(messageId ? { messageId } : {}) },
    };
  }

  const actionLogId = ctx.actionLogId;
  if (!actionLogId) {
    throw new Error("Cannot schedule a delayed send outside a workflow run");
  }

  const draft = await gmail.users.drafts.create({
    userId: USER_ID,
    requestBody: { message: { raw, ...(threadId ? { threadId } : {}) } },
  });
  const draftId = draft.data.id;
  if (!draftId) {
    throw new Error("Gmail draft create response did not include an id");
  }

  let jobId: string;
  try {
    jobId = await enqueueDelayedSend(
      { userId: ctx.userId, actionLogId, draftId },
      sendAfterSeconds,
    );
  } catch (error) {
    await deleteDraftIfPresent(gmail, draftId);
    throw error;
  }

  return {
    output: { sent: false, draftId, recipientCount },
    summary: `will send ${description} to ${plural(
      recipientCount,
      "recipient",
    )} in ${sendAfterSeconds} seconds (undo to cancel)`,
    undoPayload: { draftId, jobId, actionLogId, sent: false, to },
  };
}

/** Shared undo: cancel the pending job, delete the draft; "Already sent" after. */
export async function undoScheduledSend(
  payload: JsonObject,
  ctx: StepContext,
): Promise<void> {
  if (payload.sent === true) {
    throw new Error("Already sent");
  }

  const actionLogId =
    typeof payload.actionLogId === "string" ? payload.actionLogId : "";
  if (actionLogId) {
    const sentMessageId = await readSentMessageId(ctx.userId, actionLogId);
    if (sentMessageId) throw new Error("Already sent");
  }

  const jobId = typeof payload.jobId === "string" ? payload.jobId : "";
  if (jobId) await cancelDelayedSend(jobId);

  const draftId = typeof payload.draftId === "string" ? payload.draftId : "";
  if (draftId) {
    const { gmail } = await googleServicesFrom(ctx);
    await deleteDraftIfPresent(gmail, draftId);
  }
}

// ---------------------------------------------------------------------------
// gmail.send_email
// ---------------------------------------------------------------------------

export const sendEmailInputSchema = z.object({
  to: recipientsSchema.describe("1–5 recipient addresses you type yourself"),
  cc: z.array(recipientSchema).max(5).optional(),
  subject: z
    .string()
    .min(1)
    .max(200)
    .describe("Subject line (up to 200 characters)"),
  body: z
    .string()
    .min(1)
    .max(10000)
    .describe("Plain-text message body (up to 10,000 characters)"),
  sendAfterSeconds: sendAfterSecondsSchema,
});

export type SendEmailInput = z.infer<typeof sendEmailInputSchema>;

export const sendEmailAction: ActionDef<SendEmailInput, SendOutput> = {
  type: "gmail.send_email",
  title: "Send an email",
  description:
    "Sends a plain-text email to addresses you type. Waits 60 seconds by default so it can be undone; max 20 emails/day.",
  inputSchema: sendEmailInputSchema,
  inputFields: [
    toField,
    ccField,
    {
      name: "subject",
      type: "string",
      description: "Subject line (up to 200 characters)",
      required: true,
    },
    {
      name: "body",
      type: "string",
      description: "Plain-text message body (up to 10,000 characters)",
      required: true,
    },
    sendAfterSecondsField,
  ],
  outputFields: sendOutputFields,
  sideEffect: true,
  undoable: true,
  examples: ["email me a summary", "send the invoice to billing@acme.com"],
  logParams(input) {
    // Safeguard E: never persist the body or the subject text.
    return {
      recipientCount: input.to.length,
      ccCount: input.cc?.length ?? 0,
      subjectLength: input.subject.length,
      sendAfterSeconds: input.sendAfterSeconds ?? 60,
    };
  },
  async execute(input, ctx) {
    await enforceSendSafeguards(ctx, [...input.to, ...(input.cc ?? [])]);
    const { gmail } = await googleServicesFrom(ctx);
    const raw = buildTextRaw({
      to: input.to,
      cc: input.cc,
      subject: input.subject,
      body: input.body,
    });

    return deliverEmail({
      gmail,
      ctx,
      raw,
      to: input.to,
      recipientCount: input.to.length,
      sendAfterSeconds: input.sendAfterSeconds ?? 60,
      description: "the email",
    });
  },
  undo: undoScheduledSend,
};

// ---------------------------------------------------------------------------
// gmail.reply
// ---------------------------------------------------------------------------

export const replyInputSchema = z.object({
  gmailId: z
    .string()
    .min(1)
    .describe("Gmail message id to reply to, usually `{{trigger.gmailId}}`"),
  body: z
    .string()
    .min(1)
    .max(10000)
    .describe("Plain-text reply body (up to 10,000 characters)"),
  replyAll: z
    .boolean()
    .default(false)
    .describe(
      "Reply to everyone in the thread (original To/Cc, minus you). Default false.",
    ),
  sendAfterSeconds: sendAfterSecondsSchema,
});

export type ReplyInput = z.infer<typeof replyInputSchema>;

export const replyAction: ActionDef<ReplyInput, SendOutput> = {
  type: "gmail.reply",
  title: "Reply to an email",
  description:
    "Replies in the original thread with correct Re:/In-Reply-To headers. Reply-all uses the thread's To/Cc participants; the 60-second undo window and 20/day cap apply.",
  inputSchema: replyInputSchema,
  inputFields: [
    {
      name: "gmailId",
      type: "string",
      description: "Gmail message id to reply to, usually `{{trigger.gmailId}}`",
      required: true,
    },
    {
      name: "body",
      type: "string",
      description: "Plain-text reply body (up to 10,000 characters)",
      required: true,
    },
    {
      name: "replyAll",
      type: "boolean",
      description:
        "True = add the thread's other To/Cc participants (minus you). Default false = reply to the sender only.",
    },
    sendAfterSecondsField,
  ],
  outputFields: sendOutputFields,
  sideEffect: true,
  undoable: true,
  examples: ['reply "thanks, received" to invoice emails'],
  logParams(input) {
    return {
      gmailId: input.gmailId,
      replyAll: input.replyAll,
      sendAfterSeconds: input.sendAfterSeconds,
    };
  },
  async execute(input, ctx) {
    const { gmail } = await googleServicesFrom(ctx);
    const ownAddress = await getConnectedEmail(ctx.userId);
    const message = await getMessageResource(gmail, input.gmailId, "metadata", [
      "From",
      "Reply-To",
      "To",
      "Cc",
      "Subject",
      "Message-ID",
      "References",
    ]);
    const reply = buildDraftReply(message, input.body, {
      replyAll: input.replyAll,
      ownAddress: ownAddress ?? undefined,
    });
    const recipients = parseAddressList(reply.to);

    await enforceSendSafeguards(ctx, recipients);

    return deliverEmail({
      gmail,
      ctx,
      raw: reply.raw,
      to: recipients,
      recipientCount: recipients.length,
      sendAfterSeconds: input.sendAfterSeconds ?? 60,
      threadId: reply.threadId || undefined,
      description: "the reply",
    });
  },
  undo: undoScheduledSend,
};

// ---------------------------------------------------------------------------
// gmail.forward
// ---------------------------------------------------------------------------

export const forwardInputSchema = z.object({
  gmailId: z
    .string()
    .min(1)
    .describe("Gmail message id to forward, usually `{{trigger.gmailId}}`"),
  to: recipientsSchema.describe("1–5 destination addresses you type yourself"),
  note: z
    .string()
    .max(2000)
    .optional()
    .describe("Optional plain-text note placed above the forwarded block"),
  includeAttachments: z
    .boolean()
    .default(false)
    .describe("Re-attach the original files when their total is 20 MB or less"),
  sendAfterSeconds: sendAfterSecondsSchema,
});

export type ForwardInput = z.infer<typeof forwardInputSchema>;

function originalDate(message: gmail_v1.Schema$Message): string {
  const header = getHeader(message, "date");
  if (header) return header;
  const millis = Number(message.internalDate);
  return Number.isFinite(millis) && millis > 0
    ? new Date(millis).toISOString()
    : "";
}

async function loadForwardAttachments(
  gmail: gmail_v1.Gmail,
  gmailId: string,
  message: gmail_v1.Schema$Message,
): Promise<ForwardAttachment[]> {
  const infos = listMessageAttachments(message);
  const total = infos.reduce((sum, info) => sum + info.size, 0);
  if (total > MAX_FORWARD_ATTACHMENT_BYTES) {
    throw new Error("Attachments are too large to forward (over 20 MB)");
  }

  const attachments: ForwardAttachment[] = [];
  for (const info of infos) {
    if (!info.attachmentId) {
      throw new Error(`Could not read attachment "${info.filename}"`);
    }
    const res = await gmail.users.messages.attachments.get({
      userId: USER_ID,
      messageId: gmailId,
      id: info.attachmentId,
    });
    const data = res.data.data;
    if (!data) {
      throw new Error(`Could not read attachment "${info.filename}"`);
    }
    attachments.push({
      filename: info.filename,
      mimeType: info.mimeType,
      dataBase64Url: data,
      size: info.size,
    });
  }
  return attachments;
}

export const forwardAction: ActionDef<ForwardInput, SendOutput> = {
  type: "gmail.forward",
  title: "Forward an email",
  description:
    "Forwards an email to addresses you type, with a Fwd: subject and a forwarded-message header block. Attachments are re-attached only when requested and at most 20 MB total. 60-second undo window; 20/day cap.",
  inputSchema: forwardInputSchema,
  inputFields: [
    {
      name: "gmailId",
      type: "string",
      description: "Gmail message id to forward, usually `{{trigger.gmailId}}`",
      required: true,
    },
    toField,
    {
      name: "note",
      type: "string",
      description: "Optional note placed above the forwarded block",
    },
    {
      name: "includeAttachments",
      type: "boolean",
      description: "Re-attach the original files (only when total ≤ 20 MB)",
    },
    sendAfterSecondsField,
  ],
  outputFields: sendOutputFields,
  sideEffect: true,
  undoable: true,
  examples: ["forward invoices to my accountant"],
  logParams(input) {
    return {
      gmailId: input.gmailId,
      recipientCount: input.to.length,
      includeAttachments: input.includeAttachments,
      sendAfterSeconds: input.sendAfterSeconds,
    };
  },
  async execute(input, ctx) {
    await enforceSendSafeguards(ctx, input.to);
    const { gmail } = await googleServicesFrom(ctx);
    const message = await getMessageResource(gmail, input.gmailId, "full");

    const originalSubject = getHeader(message, "subject");
    const subject = buildForwardSubject(originalSubject);
    const body = buildForwardBody({
      note: input.note,
      from: getHeader(message, "from"),
      date: originalDate(message),
      subject: originalSubject,
      to: getHeader(message, "to"),
      body: extractBodyText(message),
    });

    const attachments = input.includeAttachments
      ? await loadForwardAttachments(gmail, input.gmailId, message)
      : [];
    const raw =
      attachments.length > 0
        ? buildForwardRaw({ to: input.to, subject, body, attachments })
        : buildTextRaw({ to: input.to, subject, body });

    return deliverEmail({
      gmail,
      ctx,
      raw,
      to: input.to,
      recipientCount: input.to.length,
      sendAfterSeconds: input.sendAfterSeconds ?? 60,
      description: "the forward",
    });
  },
  undo: undoScheduledSend,
};

export const gmailSendingActions: ActionDef[] = [
  sendEmailAction,
  replyAction,
  forwardAction,
];
