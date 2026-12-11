import { describe, expect, it, vi } from "vitest";

import type { EmailFacts } from "@/lib/email/types";

import {
  addLabelExecutor,
  archiveExecutor,
  markReadExecutor,
  starExecutor,
  unstarExecutor,
} from "./gmail-actions";
import { createMockGmail, makeEmail } from "./test-support";
import { ActionStateError, type ActionContext } from "./types";

const USER_ID = "user-1";

function contextFor(
  gmail: ActionContext["gmail"],
  overrides: Partial<EmailFacts> = {},
): ActionContext {
  return {
    userId: USER_ID,
    email: makeEmail(overrides),
    gmail,
    automationId: "automation-1",
  };
}

describe("starExecutor", () => {
  it("stars the email and undo removes STARRED again", async () => {
    const { gmail, messagesModify } = createMockGmail();
    const ctx = contextFor(gmail, { labelIds: ["INBOX"] });

    const result = await starExecutor.execute({ type: "star" }, ctx);

    expect(messagesModify).toHaveBeenCalledWith({
      userId: "me",
      id: "m1",
      requestBody: { addLabelIds: ["STARRED"], removeLabelIds: [] },
    });
    expect(result.summary).toBe("starred the email");
    expect(result.undoPayload).toEqual({
      gmailId: "m1",
      removeLabelIds: ["STARRED"],
    });

    messagesModify.mockClear();
    await starExecutor.undo?.(result.undoPayload ?? {}, {
      userId: USER_ID,
      gmail,
    });

    expect(messagesModify).toHaveBeenCalledWith({
      userId: "me",
      id: "m1",
      requestBody: { addLabelIds: [], removeLabelIds: ["STARRED"] },
    });
  });

  it("records a noop undo payload for an already-starred email", async () => {
    const { gmail, messagesModify } = createMockGmail();
    const ctx = contextFor(gmail, { labelIds: ["INBOX", "STARRED"] });

    const result = await starExecutor.execute({ type: "star" }, ctx);

    expect(result.undoPayload).toEqual({ noop: true });
    expect(result.summary).toMatch(/already starred/);
    expect(messagesModify).not.toHaveBeenCalled();

    await starExecutor.undo?.(result.undoPayload ?? {}, {
      userId: USER_ID,
      gmail,
    });
    expect(messagesModify).not.toHaveBeenCalled();
  });
});

describe("unstarExecutor", () => {
  it("unstars the email and undo restores STARRED", async () => {
    const { gmail, messagesModify } = createMockGmail();
    const ctx = contextFor(gmail, { labelIds: ["INBOX", "STARRED"] });

    const result = await unstarExecutor.execute({ type: "unstar" }, ctx);

    expect(messagesModify).toHaveBeenCalledWith({
      userId: "me",
      id: "m1",
      requestBody: { addLabelIds: [], removeLabelIds: ["STARRED"] },
    });
    expect(result.undoPayload).toEqual({
      gmailId: "m1",
      addLabelIds: ["STARRED"],
    });

    messagesModify.mockClear();
    await unstarExecutor.undo?.(result.undoPayload ?? {}, {
      userId: USER_ID,
      gmail,
    });
    expect(messagesModify).toHaveBeenCalledWith({
      userId: "me",
      id: "m1",
      requestBody: { addLabelIds: ["STARRED"], removeLabelIds: [] },
    });
  });

  it("does nothing when the email was not starred", async () => {
    const { gmail, messagesModify } = createMockGmail();
    const ctx = contextFor(gmail, { labelIds: ["INBOX"] });

    const result = await unstarExecutor.execute({ type: "unstar" }, ctx);

    expect(result.undoPayload).toEqual({ noop: true });
    expect(messagesModify).not.toHaveBeenCalled();
  });
});

describe("archiveExecutor", () => {
  it("removes INBOX and undo re-adds INBOX", async () => {
    const { gmail, messagesModify } = createMockGmail();
    const ctx = contextFor(gmail, { labelIds: ["INBOX", "UNREAD"] });

    const result = await archiveExecutor.execute({ type: "archive" }, ctx);

    expect(messagesModify).toHaveBeenCalledWith({
      userId: "me",
      id: "m1",
      requestBody: { addLabelIds: [], removeLabelIds: ["INBOX"] },
    });
    expect(result.undoPayload).toEqual({
      gmailId: "m1",
      addLabelIds: ["INBOX"],
    });

    messagesModify.mockClear();
    await archiveExecutor.undo?.(result.undoPayload ?? {}, {
      userId: USER_ID,
      gmail,
    });

    expect(messagesModify).toHaveBeenCalledWith({
      userId: "me",
      id: "m1",
      requestBody: { addLabelIds: ["INBOX"], removeLabelIds: [] },
    });
  });

  it("records noop when the email is already archived", async () => {
    const { gmail, messagesModify } = createMockGmail();
    const ctx = contextFor(gmail, { labelIds: ["UNREAD"] });

    const result = await archiveExecutor.execute({ type: "archive" }, ctx);

    expect(result.undoPayload).toEqual({ noop: true });
    expect(messagesModify).not.toHaveBeenCalled();
  });
});

describe("markReadExecutor", () => {
  it("removes UNREAD and undo restores UNREAD", async () => {
    const { gmail, messagesModify } = createMockGmail();
    const ctx = contextFor(gmail, { labelIds: ["INBOX", "UNREAD"] });

    const result = await markReadExecutor.execute({ type: "mark_read" }, ctx);

    expect(messagesModify).toHaveBeenCalledWith({
      userId: "me",
      id: "m1",
      requestBody: { addLabelIds: [], removeLabelIds: ["UNREAD"] },
    });
    expect(result.undoPayload).toEqual({
      gmailId: "m1",
      addLabelIds: ["UNREAD"],
    });

    messagesModify.mockClear();
    await markReadExecutor.undo?.(result.undoPayload ?? {}, {
      userId: USER_ID,
      gmail,
    });
    expect(messagesModify).toHaveBeenCalledWith({
      userId: "me",
      id: "m1",
      requestBody: { addLabelIds: ["UNREAD"], removeLabelIds: [] },
    });
  });

  it("records noop when the email is already read", async () => {
    const { gmail, messagesModify } = createMockGmail();
    const ctx = contextFor(gmail, { labelIds: ["INBOX"] });

    const result = await markReadExecutor.execute({ type: "mark_read" }, ctx);

    expect(result.undoPayload).toEqual({ noop: true });
    expect(messagesModify).not.toHaveBeenCalled();
  });
});

describe("addLabelExecutor", () => {
  it("reuses an existing user label and undo only detaches it from the message", async () => {
    const labelsList = vi.fn(async () => ({
      data: {
        labels: [
          { id: "SYSTEM", name: "INBOX", type: "system" },
          { id: "Label_7", name: "Recruiters", type: "user" },
        ],
      },
    }));
    const { gmail, messagesModify, labelsCreate, labelsDelete } =
      createMockGmail({ labelsList });
    const ctx = contextFor(gmail, { labelIds: ["INBOX"] });

    const result = await addLabelExecutor.execute(
      { type: "add_label", label: "recruiters" },
      ctx,
    );

    expect(labelsCreate).not.toHaveBeenCalled();
    expect(messagesModify).toHaveBeenCalledWith({
      userId: "me",
      id: "m1",
      requestBody: { addLabelIds: ["Label_7"], removeLabelIds: [] },
    });
    expect(result.undoPayload).toEqual({
      gmailId: "m1",
      removeLabelIds: ["Label_7"],
      labelId: "Label_7",
      labelWasCreated: false,
    });

    messagesModify.mockClear();
    await addLabelExecutor.undo?.(result.undoPayload ?? {}, {
      userId: USER_ID,
      gmail,
    });

    expect(messagesModify).toHaveBeenCalledWith({
      userId: "me",
      id: "m1",
      requestBody: { addLabelIds: [], removeLabelIds: ["Label_7"] },
    });
    // The user's label must never be deleted by an undo.
    expect(labelsDelete).not.toHaveBeenCalled();
    expect(labelsCreate).not.toHaveBeenCalled();
  });

  it("creates a missing label and records that it was newly created", async () => {
    const labelsList = vi.fn(async () => ({ data: { labels: [] } }));
    const labelsCreate = vi.fn(async () => ({ data: { id: "Label_8" } }));
    const { gmail, messagesModify } = createMockGmail({
      labelsList,
      labelsCreate,
    });
    const ctx = contextFor(gmail, { labelIds: ["INBOX"] });

    const result = await addLabelExecutor.execute(
      { type: "add_label", label: "Recruiters" },
      ctx,
    );

    expect(labelsCreate).toHaveBeenCalledWith({
      userId: "me",
      requestBody: {
        name: "Recruiters",
        labelListVisibility: "labelShow",
        messageListVisibility: "show",
      },
    });
    expect(messagesModify).toHaveBeenCalledWith({
      userId: "me",
      id: "m1",
      requestBody: { addLabelIds: ["Label_8"], removeLabelIds: [] },
    });
    expect(result.undoPayload).toEqual({
      gmailId: "m1",
      removeLabelIds: ["Label_8"],
      labelId: "Label_8",
      labelWasCreated: true,
    });
  });

  it("records noop when the message already carries the label", async () => {
    const labelsList = vi.fn(async () => ({
      data: { labels: [{ id: "Label_7", name: "Recruiters", type: "user" }] },
    }));
    const { gmail, messagesModify } = createMockGmail({ labelsList });
    const ctx = contextFor(gmail, { labelIds: ["INBOX", "Label_7"] });

    const result = await addLabelExecutor.execute(
      { type: "add_label", label: "Recruiters" },
      ctx,
    );

    expect(result.undoPayload).toEqual({ noop: true });
    expect(messagesModify).not.toHaveBeenCalled();

    await addLabelExecutor.undo?.(result.undoPayload ?? {}, {
      userId: USER_ID,
      gmail,
    });
    expect(messagesModify).not.toHaveBeenCalled();
  });
});

describe("undo payload validation", () => {
  it("refuses a payload without a Gmail message id", async () => {
    const { gmail } = createMockGmail();

    await expect(
      starExecutor.undo?.({ removeLabelIds: ["STARRED"] }, {
        userId: USER_ID,
        gmail,
      }),
    ).rejects.toBeInstanceOf(ActionStateError);
  });
});
