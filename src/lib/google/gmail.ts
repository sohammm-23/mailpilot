import type { gmail_v1 } from "googleapis";

import type { EmailFacts } from "@/lib/email/types";
import { toEmailFacts } from "@/lib/google/parse-message";

const USER_ID = "me";
const PAGE_SIZE = 500;

/** Gmail system label ids used by the action helpers. */
export const GMAIL_LABEL_IDS = {
  STARRED: "STARRED",
  INBOX: "INBOX",
  UNREAD: "UNREAD",
} as const;

/**
 * Thrown when `users.history.list` rejects with 404, which means the stored
 * `startHistoryId` is too old (Gmail keeps history for roughly a week). The
 * caller must reset to the current historyId and skip the backlog.
 */
export class HistoryTooOldError extends Error {
  constructor(message = "Gmail history is too old; a full sync is required") {
    super(message);
    this.name = "HistoryTooOldError";
  }
}

function isNotFoundError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const candidate = error as {
    code?: unknown;
    status?: unknown;
    response?: { status?: unknown };
  };
  return (
    Number(candidate.code) === 404 ||
    Number(candidate.status) === 404 ||
    Number(candidate.response?.status) === 404
  );
}

export type HistoryAdded = {
  /** Unique message ids added since `startHistoryId`. */
  messageIds: string[];
  /** Mailbox history id after the last page; pass it as the next start. */
  newHistoryId: string;
};

/** The mailbox's current historyId (from `users.getProfile`). */
export async function getProfileHistoryId(
  gmail: gmail_v1.Gmail,
): Promise<string> {
  const res = await gmail.users.getProfile({ userId: USER_ID });
  const historyId = res.data.historyId;
  if (!historyId) {
    throw new Error("Gmail profile response did not include a historyId");
  }
  return historyId;
}

/**
 * List message ids added since `startHistoryId`, following every page.
 * Only `messageAdded` records are requested; ids are de-duplicated.
 */
export async function listHistoryAdded(
  gmail: gmail_v1.Gmail,
  startHistoryId: string,
): Promise<HistoryAdded> {
  const messageIds = new Set<string>();
  let pageToken: string | undefined;
  let newHistoryId = startHistoryId;

  do {
    let res: { data: gmail_v1.Schema$ListHistoryResponse };
    try {
      res = await gmail.users.history.list({
        userId: USER_ID,
        startHistoryId,
        historyTypes: ["messageAdded"],
        maxResults: PAGE_SIZE,
        pageToken,
      });
    } catch (error) {
      if (isNotFoundError(error)) {
        throw new HistoryTooOldError();
      }
      throw error;
    }

    const data = res.data;
    for (const record of data.history ?? []) {
      for (const added of record.messagesAdded ?? []) {
        const id = added.message?.id;
        if (id) messageIds.add(id);
      }
    }

    if (data.historyId) newHistoryId = data.historyId;
    pageToken = data.nextPageToken ?? undefined;
  } while (pageToken);

  return { messageIds: [...messageIds], newHistoryId };
}

/**
 * Newest `limit` message ids, used for the initial sync and dry runs.
 * `includeSpamTrash` is left off so SPAM/TRASH never enter the backlog.
 */
export async function listRecentMessageIds(
  gmail: gmail_v1.Gmail,
  limit: number,
): Promise<string[]> {
  if (limit <= 0) return [];

  const ids: string[] = [];
  let pageToken: string | undefined;

  do {
    const res = await gmail.users.messages.list({
      userId: USER_ID,
      maxResults: Math.min(limit - ids.length, PAGE_SIZE),
      pageToken,
      includeSpamTrash: false,
      // Dry runs / initial views should only consider received mail.
      labelIds: ["INBOX"],
    });

    for (const message of res.data.messages ?? []) {
      if (message.id) ids.push(message.id);
    }

    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken && ids.length < limit);

  return ids.slice(0, limit);
}

/** Fetch a full message and convert it to the shared `EmailFacts` shape. */
export async function getMessage(
  gmail: gmail_v1.Gmail,
  id: string,
): Promise<EmailFacts> {
  const res = await gmail.users.messages.get({
    userId: USER_ID,
    id,
    format: "full",
  });
  return toEmailFacts(res.data);
}

/** Add and/or remove label ids on a single message. */
export async function modifyLabels(
  gmail: gmail_v1.Gmail,
  id: string,
  labels: { add?: string[]; remove?: string[] },
): Promise<void> {
  const addLabelIds = labels.add ?? [];
  const removeLabelIds = labels.remove ?? [];
  if (addLabelIds.length === 0 && removeLabelIds.length === 0) return;

  await gmail.users.messages.modify({
    userId: USER_ID,
    id,
    requestBody: { addLabelIds, removeLabelIds },
  });
}

export async function star(gmail: gmail_v1.Gmail, id: string): Promise<void> {
  await modifyLabels(gmail, id, { add: [GMAIL_LABEL_IDS.STARRED] });
}

export async function unstar(
  gmail: gmail_v1.Gmail,
  id: string,
): Promise<void> {
  await modifyLabels(gmail, id, { remove: [GMAIL_LABEL_IDS.STARRED] });
}

export async function archive(
  gmail: gmail_v1.Gmail,
  id: string,
): Promise<void> {
  await modifyLabels(gmail, id, { remove: [GMAIL_LABEL_IDS.INBOX] });
}

export async function markRead(
  gmail: gmail_v1.Gmail,
  id: string,
): Promise<void> {
  await modifyLabels(gmail, id, { remove: [GMAIL_LABEL_IDS.UNREAD] });
}

/**
 * Find a user label by name (case-insensitive), creating it if needed.
 * Returns the label id. System labels are never matched.
 */
export async function ensureLabelByName(
  gmail: gmail_v1.Gmail,
  name: string,
): Promise<string> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("Label name must not be empty");

  const res = await gmail.users.labels.list({ userId: USER_ID });
  const existing = (res.data.labels ?? []).find(
    (label) =>
      label.type !== "system" &&
      label.name?.toLowerCase() === trimmed.toLowerCase(),
  );
  if (existing?.id) return existing.id;

  const created = await gmail.users.labels.create({
    userId: USER_ID,
    requestBody: {
      name: trimmed,
      labelListVisibility: "labelShow",
      messageListVisibility: "show",
    },
  });
  const createdId = created.data.id;
  if (!createdId) {
    throw new Error(`Failed to create Gmail label "${trimmed}"`);
  }
  return createdId;
}

/** Add a label by display name, creating the label first if necessary. */
export async function addLabelByName(
  gmail: gmail_v1.Gmail,
  id: string,
  name: string,
): Promise<string> {
  const labelId = await ensureLabelByName(gmail, name);
  await modifyLabels(gmail, id, { add: [labelId] });
  return labelId;
}

// ---------------------------------------------------------------------------
// v2 integration helpers. Appended for src/lib/integrations/gmail/**; the
// existing helpers above keep their behaviour for the v1 engine.
// ---------------------------------------------------------------------------

/**
 * Fetch the raw Gmail message resource (headers, parts, label ids) instead of
 * the reduced `EmailFacts` shape. `metadata` skips bodies, which is enough for
 * label actions and keeps responses small.
 */
export async function getMessageResource(
  gmail: gmail_v1.Gmail,
  id: string,
  format: "full" | "metadata" | "raw" = "full",
  metadataHeaders?: string[],
): Promise<gmail_v1.Schema$Message> {
  const res = await gmail.users.messages.get({
    userId: USER_ID,
    id,
    format,
    metadataHeaders,
  });
  return res.data;
}

/** Attachment metadata from a (full-format) Gmail message. */
export type GmailAttachmentInfo = {
  filename: string;
  mimeType: string;
  size: number;
  attachmentId: string | null;
  partId: string | null;
};

/** Walk every part and list the ones that carry a filename (attachments). */
export function listMessageAttachments(
  message: gmail_v1.Schema$Message,
): GmailAttachmentInfo[] {
  const attachments: GmailAttachmentInfo[] = [];

  const walk = (part: gmail_v1.Schema$MessagePart | undefined): void => {
    if (!part) return;
    if (part.filename && part.filename.trim()) {
      attachments.push({
        filename: part.filename,
        mimeType: part.mimeType ?? "",
        size: part.body?.size ?? 0,
        attachmentId: part.body?.attachmentId ?? null,
        partId: part.partId ?? null,
      });
    }
    for (const child of part.parts ?? []) walk(child);
  };

  walk(message.payload);
  return attachments;
}
