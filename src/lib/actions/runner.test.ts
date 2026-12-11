import { describe, expect, it, vi } from "vitest";

import type { Action } from "@/lib/engine/rule-schema";

import {
  buildIdempotencyKey,
  runActions,
  type RunActionsParams,
} from "./runner";
import { createFakeStore, createMockGmail, makeEmail } from "./test-support";

function params(overrides: Partial<RunActionsParams> = {}): RunActionsParams {
  return {
    userId: "user-1",
    automationId: "automation-1",
    mode: "auto",
    email: makeEmail(),
    actions: [{ type: "star" }],
    reasons: ["matched from_contains"],
    ...overrides,
  };
}

describe("buildIdempotencyKey", () => {
  it("is a deterministic sha256 over user, automation, message, index and type", () => {
    const key = buildIdempotencyKey("u1", "a1", "m1", 0, "star");

    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(key).toBe(buildIdempotencyKey("u1", "a1", "m1", 0, "star"));
    expect(key).not.toBe(buildIdempotencyKey("u1", "a1", "m1", 1, "star"));
    expect(key).not.toBe(buildIdempotencyKey("u1", "a1", "m1", 0, "archive"));
    expect(key).not.toBe(buildIdempotencyKey("u2", "a1", "m1", 0, "star"));
  });
});

describe("runActions in suggest mode", () => {
  it("logs a suggested row without touching Gmail or approvals", async () => {
    const store = createFakeStore();
    const { gmail, messagesModify } = createMockGmail();

    const results = await runActions(params({ mode: "suggest" }), {
      store,
      gmail,
    });

    expect(messagesModify).not.toHaveBeenCalled();
    expect(store.approvals).toHaveLength(0);
    expect(store.logs).toHaveLength(1);
    expect(store.logs[0]).toMatchObject({
      status: "suggested",
      gmailId: "m1",
      action: "star",
      undoPayload: null,
      error: null,
    });
    expect(store.logs[0].reason).toBe(
      "matched from_contains; star the email",
    );
    expect(results).toEqual([
      {
        actionLogId: store.logs[0].id,
        type: "star",
        status: "suggested",
        summary: "star the email",
      },
    ]);
  });
});

describe("runActions in approve mode", () => {
  it("logs a pending row and one web approval per action, without executing", async () => {
    const store = createFakeStore();
    const { gmail, messagesModify } = createMockGmail();
    const actions: Action[] = [{ type: "star" }, { type: "archive" }];

    const results = await runActions(params({ mode: "approve", actions }), {
      store,
      gmail,
    });

    expect(messagesModify).not.toHaveBeenCalled();
    expect(store.logs.map((row) => row.status)).toEqual(["pending", "pending"]);
    expect(store.approvals).toHaveLength(2);
    for (const approval of store.approvals) {
      expect(approval.channel).toBe("web");
      expect(approval.decision).toBeNull();
      expect(store.logs.some((row) => row.id === approval.actionLogId)).toBe(
        true,
      );
    }
    expect(results.map((result) => result.status)).toEqual([
      "pending",
      "pending",
    ]);
  });
});

describe("runActions in auto mode", () => {
  it("executes the action and stores its undo payload", async () => {
    const store = createFakeStore();
    const { gmail, messagesModify } = createMockGmail();

    const results = await runActions(params(), { store, gmail });

    expect(messagesModify).toHaveBeenCalledTimes(1);
    expect(store.logs[0]).toMatchObject({
      status: "done",
      undoPayload: { gmailId: "m1", removeLabelIds: ["STARRED"] },
      error: null,
    });
    expect(store.logs[0].reason).toBe(
      "matched from_contains; starred the email",
    );
    expect(results[0]).toMatchObject({ status: "done" });
  });

  it("persists a body-free email snapshot in params", async () => {
    const store = createFakeStore();
    const labelsList = vi.fn(async () => ({
      data: { labels: [{ id: "Label_7", name: "Recruiters", type: "user" }] },
    }));
    const { gmail } = createMockGmail({ labelsList });

    await runActions(
      params({ actions: [{ type: "add_label", label: "Recruiters" }] }),
      { store, gmail },
    );

    expect(store.logs[0].params).toEqual({
      action: { type: "add_label", label: "Recruiters" },
      email: { threadId: "t1", labelIds: ["INBOX", "UNREAD"] },
    });
    const serialized = JSON.stringify(store.logs[0].params);
    expect(serialized).not.toContain("bodyText");
    expect(serialized).not.toContain("The full body");
  });

  it("does not execute anything a second time for the same idempotency key", async () => {
    const store = createFakeStore();
    const { gmail, messagesModify } = createMockGmail();

    const first = await runActions(params(), { store, gmail });
    const second = await runActions(params(), { store, gmail });

    expect(first[0].status).toBe("done");
    expect(second).toEqual([
      {
        actionLogId: null,
        type: "star",
        status: "skipped",
        summary: "already handled",
      },
    ]);
    expect(messagesModify).toHaveBeenCalledTimes(1);
    expect(store.logs).toHaveLength(1);
  });

  it("isolates failures: one failing action does not stop the others", async () => {
    const store = createFakeStore();
    const messagesModify = vi.fn(
      async (args: { requestBody?: { removeLabelIds?: string[] } }) => {
        if (args.requestBody?.removeLabelIds?.includes("INBOX")) {
          throw new Error("gmail exploded");
        }
        return { data: {} };
      },
    );
    const { gmail } = createMockGmail({ messagesModify });

    const results = await runActions(
      params({ actions: [{ type: "archive" }, { type: "star" }] }),
      { store, gmail },
    );

    expect(results.map((result) => result.status)).toEqual([
      "failed",
      "done",
    ]);
    expect(store.logs.map((row) => row.status)).toEqual(["failed", "done"]);
    expect(store.logs[0].error).toBe("gmail exploded");
    expect(store.logs[0].reason).toBe(
      "matched from_contains; archive the email",
    );
    expect(store.logs[1].undoPayload).toEqual({
      gmailId: "m1",
      removeLabelIds: ["STARRED"],
    });
  });

  it("sanitizes errors before logging them", async () => {
    const store = createFakeStore();
    const messagesModify = vi.fn(async () => {
      throw new Error("Gmail rejected ya29.secret-token for this mailbox");
    });
    const { gmail } = createMockGmail({ messagesModify });

    const results = await runActions(params(), { store, gmail });

    expect(results[0].status).toBe("failed");
    expect(store.logs[0].status).toBe("failed");
    expect(store.logs[0].error).not.toContain("ya29.secret-token");
    expect(store.logs[0].error).not.toContain("ya29.");
    expect(store.logs[0].error).toContain("[redacted-token]");
    expect(store.logs[0].error?.length).toBeLessThanOrEqual(300);
  });

  it("truncates long error messages to 300 characters", async () => {
    const store = createFakeStore();
    const messagesModify = vi.fn(async () => {
      throw new Error("e".repeat(1000));
    });
    const { gmail } = createMockGmail({ messagesModify });

    await runActions(params(), { store, gmail });

    expect(store.logs[0].error).toHaveLength(300);
  });

  it("logs actions that are still coming soon as failed", async () => {
    const store = createFakeStore();
    const { gmail } = createMockGmail();

    const results = await runActions(
      params({ actions: [{ type: "telegram_notify", template: "summary" }] }),
      { store, gmail },
    );

    expect(results[0].status).toBe("failed");
    expect(store.logs[0].status).toBe("failed");
    expect(store.logs[0].error).toMatch(/coming soon/);
  });

  it("returns an empty summary for an empty action list", async () => {
    const store = createFakeStore();
    const { gmail } = createMockGmail();

    await expect(
      runActions(params({ actions: [] }), { store, gmail }),
    ).resolves.toEqual([]);
    expect(store.logs).toHaveLength(0);
  });
});
