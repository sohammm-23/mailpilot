import { describe, expect, it, vi } from "vitest";

import { approveAction, rejectAction, REJECTED_ERROR } from "./approve";
import type { Action } from "@/lib/engine/rule-schema";
import { runActions } from "./runner";
import { createFakeStore, createMockGmail, makeEmail } from "./test-support";
import { ActionLogNotFoundError, ActionOwnershipError, ActionStateError } from "./types";

async function createPendingAction(
  store: ReturnType<typeof createFakeStore>,
  gmail: Parameters<typeof runActions>[1]["gmail"],
  action: Action = { type: "star" },
): Promise<string> {
  const [result] = await runActions(
    {
      userId: "user-1",
      automationId: "automation-1",
      mode: "approve",
      email: makeEmail(),
      actions: [action],
      reasons: ["matched from_domain"],
    },
    { store, gmail },
  );
  if (!result.actionLogId) throw new Error("pending action was not logged");
  return result.actionLogId;
}

describe("approveAction", () => {
  it("executes a pending action and marks the approval approved", async () => {
    const store = createFakeStore();
    const { gmail, messagesModify } = createMockGmail();
    const id = await createPendingAction(store, gmail);
    const now = new Date("2026-02-03T04:05:06Z");

    const result = await approveAction(id, "user-1", {
      store,
      gmail,
      now: () => now,
    });

    expect(result).toEqual({
      actionLogId: id,
      status: "done",
      summary: "starred the email",
    });
    expect(messagesModify).toHaveBeenCalledWith({
      userId: "me",
      id: "m1",
      requestBody: { addLabelIds: ["STARRED"], removeLabelIds: [] },
    });
    expect(store.logs[0]).toMatchObject({
      status: "done",
      error: null,
      undoPayload: { gmailId: "m1", removeLabelIds: ["STARRED"] },
    });
    expect(store.approvals[0].decision).toBe("approved");
    expect(store.approvals[0].decidedAt).toBe(now);
  });

  it("refuses to approve another user's action", async () => {
    const store = createFakeStore();
    const { gmail, messagesModify } = createMockGmail();
    const id = await createPendingAction(store, gmail);

    await expect(
      approveAction(id, "intruder", { store, gmail }),
    ).rejects.toBeInstanceOf(ActionOwnershipError);

    expect(messagesModify).not.toHaveBeenCalled();
    expect(store.logs[0].status).toBe("pending");
    expect(store.approvals[0].decision).toBeNull();
  });

  it("throws a typed error for an unknown action log", async () => {
    const store = createFakeStore();
    const { gmail } = createMockGmail();

    await expect(
      approveAction("does-not-exist", "user-1", { store, gmail }),
    ).rejects.toBeInstanceOf(ActionLogNotFoundError);
  });

  it("refuses to approve an action that is no longer pending", async () => {
    const store = createFakeStore();
    const { gmail } = createMockGmail();
    const [done] = await runActions(
      {
        userId: "user-1",
        automationId: "automation-1",
        mode: "auto",
        email: makeEmail(),
        actions: [{ type: "star" }],
        reasons: [],
      },
      { store, gmail },
    );

    await expect(
      approveAction(done.actionLogId ?? "", "user-1", { store, gmail }),
    ).rejects.toBeInstanceOf(ActionStateError);
  });

  it("marks the action failed and sanitizes errors when Gmail fails", async () => {
    const store = createFakeStore();
    const messagesModify = vi.fn(async () => {
      throw new Error("nope: ya29.secret-token");
    });
    const { gmail } = createMockGmail({ messagesModify });
    const id = await createPendingAction(store, gmail);

    const result = await approveAction(id, "user-1", { store, gmail });

    expect(result.status).toBe("failed");
    expect(result.error).not.toContain("ya29.secret-token");
    expect(store.logs[0].status).toBe("failed");
    expect(store.logs[0].error).not.toContain("ya29.secret-token");
    // The user's decision is still recorded.
    expect(store.approvals[0].decision).toBe("approved");
  });
});

describe("rejectAction", () => {
  it("marks the action undone with a rejected error and records the decision", async () => {
    const store = createFakeStore();
    const { gmail, messagesModify } = createMockGmail();
    const id = await createPendingAction(store, gmail);
    const now = new Date("2026-02-03T04:05:06Z");

    const result = await rejectAction(id, "user-1", {
      store,
      gmail,
      now: () => now,
    });

    expect(result).toEqual({ actionLogId: id, status: "undone" });
    expect(messagesModify).not.toHaveBeenCalled();
    expect(store.logs[0].status).toBe("undone");
    expect(store.logs[0].error).toBe(REJECTED_ERROR);
    expect(store.approvals[0].decision).toBe("rejected");
    expect(store.approvals[0].decidedAt).toBe(now);
  });

  it("is idempotent for an already-rejected action", async () => {
    const store = createFakeStore();
    const { gmail } = createMockGmail();
    const id = await createPendingAction(store, gmail);

    await rejectAction(id, "user-1", { store, gmail });
    await expect(
      rejectAction(id, "user-1", { store, gmail }),
    ).resolves.toEqual({ actionLogId: id, status: "undone" });
  });

  it("refuses to reject another user's action", async () => {
    const store = createFakeStore();
    const { gmail } = createMockGmail();
    const id = await createPendingAction(store, gmail);

    await expect(
      rejectAction(id, "intruder", { store, gmail }),
    ).rejects.toBeInstanceOf(ActionOwnershipError);
    expect(store.logs[0].status).toBe("pending");
  });

  it("throws a typed error for an unknown action log", async () => {
    const store = createFakeStore();
    const { gmail } = createMockGmail();

    await expect(
      rejectAction("does-not-exist", "user-1", { store, gmail }),
    ).rejects.toBeInstanceOf(ActionLogNotFoundError);
  });

  it("refuses to reject a completed action", async () => {
    const store = createFakeStore();
    const { gmail } = createMockGmail();
    const [done] = await runActions(
      {
        userId: "user-1",
        automationId: "automation-1",
        mode: "auto",
        email: makeEmail(),
        actions: [{ type: "star" }],
        reasons: [],
      },
      { store, gmail },
    );

    await expect(
      rejectAction(done.actionLogId ?? "", "user-1", { store, gmail }),
    ).rejects.toBeInstanceOf(ActionStateError);
  });
});
