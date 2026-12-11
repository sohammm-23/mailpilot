import type { gmail_v1 } from "googleapis";

import type { Action } from "@/lib/engine/rule-schema";
import { GMAIL_LABEL_IDS, ensureLabelByName, modifyLabels } from "@/lib/google/gmail";

import {
  ActionStateError,
  type ActionContext,
  type ActionExecutor,
  type ActionResult,
} from "./types";

const USER_ID = "me";

/**
 * Undo payload convention. Every payload is plain JSON (it is persisted):
 *
 *   { noop: true }                                  the action changed nothing
 *   { gmailId, addLabelIds: [...], removeLabelIds: [...] }
 *
 * `addLabelIds` / `removeLabelIds` are the inverse of what the action did, so
 * undo restores the label set the message had *before* the action ran.
 */
export type LabelUndoPayload = {
  noop?: true;
  gmailId?: string;
  addLabelIds?: string[];
  removeLabelIds?: string[];
  labelId?: string;
  labelWasCreated?: boolean;
};

function hasLabel(labelIds: string[], labelId: string): boolean {
  return labelIds.includes(labelId);
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function requiredGmailId(payload: Record<string, unknown>): string {
  const gmailId = payload.gmailId;
  if (typeof gmailId !== "string" || gmailId.length === 0) {
    throw new ActionStateError("Undo payload is missing the Gmail message id");
  }
  return gmailId;
}

/** Apply the inverse label change described by an undo payload. */
async function undoLabelChanges(
  payload: Record<string, unknown>,
  gmail: gmail_v1.Gmail,
): Promise<void> {
  if (payload.noop === true) return;

  await modifyLabels(gmail, requiredGmailId(payload), {
    add: stringArray(payload.addLabelIds),
    remove: stringArray(payload.removeLabelIds),
  });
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

export const starExecutor: ActionExecutor<Extract<Action, { type: "star" }>> = {
  type: "star",
  async execute(_action, ctx: ActionContext): Promise<ActionResult> {
    if (hasLabel(ctx.email.labelIds, GMAIL_LABEL_IDS.STARRED)) {
      return { undoPayload: { noop: true }, summary: "email was already starred" };
    }

    await modifyLabels(ctx.gmail, ctx.email.gmailId, {
      add: [GMAIL_LABEL_IDS.STARRED],
    });
    return {
      undoPayload: {
        gmailId: ctx.email.gmailId,
        removeLabelIds: [GMAIL_LABEL_IDS.STARRED],
      },
      summary: "starred the email",
    };
  },
  async undo(payload, ctx) {
    await undoLabelChanges(payload, ctx.gmail);
  },
};

export const unstarExecutor: ActionExecutor<
  Extract<Action, { type: "unstar" }>
> = {
  type: "unstar",
  async execute(_action, ctx: ActionContext): Promise<ActionResult> {
    if (!hasLabel(ctx.email.labelIds, GMAIL_LABEL_IDS.STARRED)) {
      return {
        undoPayload: { noop: true },
        summary: "email was not starred",
      };
    }

    await modifyLabels(ctx.gmail, ctx.email.gmailId, {
      remove: [GMAIL_LABEL_IDS.STARRED],
    });
    return {
      undoPayload: {
        gmailId: ctx.email.gmailId,
        addLabelIds: [GMAIL_LABEL_IDS.STARRED],
      },
      summary: "unstarred the email",
    };
  },
  async undo(payload, ctx) {
    await undoLabelChanges(payload, ctx.gmail);
  },
};

export const addLabelExecutor: ActionExecutor<
  Extract<Action, { type: "add_label" }>
> = {
  type: "add_label",
  async execute(action, ctx: ActionContext): Promise<ActionResult> {
    const name = action.label.trim();
    const existingId = await findUserLabelId(ctx.gmail, name);
    const labelWasCreated = existingId === null;
    const labelId = existingId ?? (await ensureLabelByName(ctx.gmail, name));

    if (hasLabel(ctx.email.labelIds, labelId)) {
      return {
        undoPayload: { noop: true },
        summary: `email already had label "${name}"`,
      };
    }

    await modifyLabels(ctx.gmail, ctx.email.gmailId, { add: [labelId] });
    return {
      undoPayload: {
        gmailId: ctx.email.gmailId,
        removeLabelIds: [labelId],
        labelId,
        labelWasCreated,
      },
      summary: `added label "${name}"`,
    };
  },
  async undo(payload, ctx) {
    // Only detach the label from this message. Never delete the user's label:
    // it may be used by other messages or automations.
    await undoLabelChanges(payload, ctx.gmail);
  },
};

export const archiveExecutor: ActionExecutor<
  Extract<Action, { type: "archive" }>
> = {
  type: "archive",
  async execute(_action, ctx: ActionContext): Promise<ActionResult> {
    if (!hasLabel(ctx.email.labelIds, GMAIL_LABEL_IDS.INBOX)) {
      return { undoPayload: { noop: true }, summary: "email was already archived" };
    }

    await modifyLabels(ctx.gmail, ctx.email.gmailId, {
      remove: [GMAIL_LABEL_IDS.INBOX],
    });
    return {
      undoPayload: {
        gmailId: ctx.email.gmailId,
        addLabelIds: [GMAIL_LABEL_IDS.INBOX],
      },
      summary: "archived the email",
    };
  },
  async undo(payload, ctx) {
    // Restore INBOX; the other labels were never touched.
    await undoLabelChanges(payload, ctx.gmail);
  },
};

export const markReadExecutor: ActionExecutor<
  Extract<Action, { type: "mark_read" }>
> = {
  type: "mark_read",
  async execute(_action, ctx: ActionContext): Promise<ActionResult> {
    if (!hasLabel(ctx.email.labelIds, GMAIL_LABEL_IDS.UNREAD)) {
      return {
        undoPayload: { noop: true },
        summary: "email was already read",
      };
    }

    await modifyLabels(ctx.gmail, ctx.email.gmailId, {
      remove: [GMAIL_LABEL_IDS.UNREAD],
    });
    return {
      undoPayload: {
        gmailId: ctx.email.gmailId,
        addLabelIds: [GMAIL_LABEL_IDS.UNREAD],
      },
      summary: "marked the email as read",
    };
  },
  async undo(payload, ctx) {
    await undoLabelChanges(payload, ctx.gmail);
  },
};
