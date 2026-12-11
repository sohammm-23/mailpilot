import { describe, expect, it, vi } from "vitest";

import type { Action } from "@/lib/engine/rule-schema";

import { runActions, type RunActionsMode } from "./runner";
import { createFakeStore, createMockGmail, makeEmail } from "./test-support";
import { undoAction } from "./undo";
import {
  ActionLogNotFoundError,
  ActionNotUndoableError,
  ActionOwnershipError,
  ActionStateError,
} from "./types";

async function runAuto(
  store: ReturnType<typeof createFakeStore>,
  gmail: Parameters<typeof runActions>[1]["gmail"],
  action: Action = { type: "star" },
  mode: RunActionsMode = "auto",
): Promise<string> {
  const [result] = await runActions(
    {
      userId: "user-1",
      automationId: "automation-1",
      mode,
      email: makeEmail(),
      actions: [action],
      reasons: [],
    },
    { store, gmail },
  );
  if (!result.actionLogId) throw new Error("action was not logged");
  return result.actionLogId;
}

describe("undoAction", () => {
  it("runs the executor undo and marks the row undone", async () => {
    const store = createFakeStore();
    const { gmail, messagesModify } = createMockGmail();
    const id = await runAuto(store, gmail);

    messagesModify.mockClear();
    const result = await undoAction(id, "user-1", { store, gmail });

    expect(result).toEqual({ actionLogId: id, alreadyUndone: false });
    expect(messagesModify).toHaveBeenCalledWith({
      userId: "me",
      id: "m1",
      requestBody: { addLabelIds: [], removeLabelIds: ["STARRED"] },
    });
    expect(store.logs[0].status).toBe("undone");
  });

  it("is idempotent: undoing twice only touches Gmail once", async () => {
    const store = createFakeStore();
    const { gmail, messagesModify } = createMockGmail();
    const id = await runAuto(store, gmail);
    messagesModify.mockClear();

    await undoAction(id, "user-1", { store, gmail });
    const second = await undoAction(id, "user-1", { store, gmail });

    expect(second).toEqual({ actionLogId: id, alreadyUndone: true });
    expect(messagesModify).toHaveBeenCalledTimes(1);
  });

  it("refuses to undo another user's action", async () => {
    const store = createFakeStore();
    const { gmail, messagesModify } = createMockGmail();
    const id = await runAuto(store, gmail);
    messagesModify.mockClear();

    await expect(
      undoAction(id, "intruder", { store, gmail }),
    ).rejects.toBeInstanceOf(ActionOwnershipError);

    expect(messagesModify).not.toHaveBeenCalled();
    expect(store.logs[0].status).toBe("done");
  });

  it("throws a typed error for an unknown action log", async () => {
    const store = createFakeStore();
    const { gmail } = createMockGmail();

    await expect(
      undoAction("does-not-exist", "user-1", { store, gmail }),
    ).rejects.toBeInstanceOf(ActionLogNotFoundError);
  });

  it("refuses to undo an action that was only suggested or is pending", async () => {
    const suggestedStore = createFakeStore();
    const pendingStore = createFakeStore();
    const { gmail, messagesModify } = createMockGmail();
    const suggestedId = await runAuto(
      suggestedStore,
      gmail,
      { type: "star" },
      "suggest",
    );
    const pendingId = await runAuto(
      pendingStore,
      gmail,
      { type: "star" },
      "approve",
    );
    messagesModify.mockClear();

    await expect(
      undoAction(suggestedId, "user-1", { store: suggestedStore, gmail }),
    ).rejects.toBeInstanceOf(ActionStateError);
    await expect(
      undoAction(pendingId, "user-1", { store: pendingStore, gmail }),
    ).rejects.toBeInstanceOf(ActionStateError);
    expect(messagesModify).not.toHaveBeenCalled();
  });

  it("refuses actions without an undo implementation", async () => {
    const store = createFakeStore();
    const { gmail, messagesModify } = createMockGmail();
    const row = await store.insertActionLogIfNew({
      userId: "user-1",
      automationId: null,
      gmailId: "m1",
      action: "telegram_notify",
      params: {},
      reason: "notify",
      status: "done",
      undoPayload: null,
      idempotencyKey: "seeded-key",
      error: null,
    });

    await expect(
      undoAction(row?.id ?? "", "user-1", { store, gmail }),
    ).rejects.toBeInstanceOf(ActionNotUndoableError);
    expect(messagesModify).not.toHaveBeenCalled();
  });

  it("does not call Gmail when the action was a no-op", async () => {
    const store = createFakeStore();
    const { gmail, messagesModify } = createMockGmail();
    const [result] = await runActions(
      {
        userId: "user-1",
        automationId: "automation-1",
        mode: "auto",
        email: makeEmail({ labelIds: ["INBOX", "STARRED"] }),
        actions: [{ type: "star" }],
        reasons: [],
      },
      { store, gmail },
    );
    messagesModify.mockClear();

    const undo = await undoAction(result.actionLogId ?? "", "user-1", {
      store,
      gmail,
    });

    expect(undo.alreadyUndone).toBe(false);
    expect(messagesModify).not.toHaveBeenCalled();
    expect(store.logs[0].undoPayload).toEqual({ noop: true });
    expect(store.logs[0].status).toBe("undone");
  });

  it("undoes add_label by detaching it without deleting the label", async () => {
    const store = createFakeStore();
    const labelsList = vi.fn(async () => ({
      data: { labels: [{ id: "Label_7", name: "Recruiters", type: "user" }] },
    }));
    const { gmail, messagesModify, labelsDelete } = createMockGmail({
      labelsList,
    });
    const id = await runAuto(store, gmail, {
      type: "add_label",
      label: "Recruiters",
    });
    messagesModify.mockClear();

    await undoAction(id, "user-1", { store, gmail });

    expect(messagesModify).toHaveBeenCalledWith({
      userId: "me",
      id: "m1",
      requestBody: { addLabelIds: [], removeLabelIds: ["Label_7"] },
    });
    expect(labelsDelete).not.toHaveBeenCalled();
  });
});
