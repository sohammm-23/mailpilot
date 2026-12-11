import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  ActionNotUndoableError,
  ActionOwnershipError,
  ActionStateError,
} from "@/lib/actions/types";
import { createRegistry } from "@/lib/workflow/registry";
import { undoStep, type UndoStepDeps } from "@/lib/workflow/undo";
import {
  createFakeWorkflowStore,
  createTestContext,
  TEST_NOW,
} from "@/lib/workflow/test-support";
import type { Integration, JsonObject } from "@/lib/workflow/types";

function asJsonSchema(schema: z.ZodType): z.ZodType<JsonObject> {
  return schema as unknown as z.ZodType<JsonObject>;
}

function makeDeps() {
  const undo = vi.fn(async () => undefined);
  const integration: Integration = {
    id: "test",
    title: "Test",
    description: "test",
    connection: "none",
    triggers: [],
    actions: [
      {
        type: "test.send",
        title: "Send",
        description: "send",
        inputSchema: asJsonSchema(z.object({})),
        inputFields: [],
        outputFields: [],
        sideEffect: true,
        undoable: true,
        execute: async () => ({ output: {}, summary: "sent" }),
        undo,
      },
      {
        type: "test.fire",
        title: "Fire",
        description: "not undoable",
        inputSchema: asJsonSchema(z.object({})),
        inputFields: [],
        outputFields: [],
        sideEffect: true,
        undoable: false,
        execute: async () => ({ output: {}, summary: "fired" }),
      },
    ],
  };

  const store = createFakeWorkflowStore();
  const deps: UndoStepDeps = {
    store,
    registry: createRegistry([integration]),
    createContext: (params) =>
      createTestContext({
        userId: params.userId,
        automationId: params.automationId,
        eventId: params.eventId,
        dryRun: params.dryRun,
        now: params.now,
      }),
    clock: () => TEST_NOW,
  };

  return { deps, store, undo };
}

async function seedLog(
  store: ReturnType<typeof createFakeWorkflowStore>,
  overrides: {
    action?: string;
    userId?: string;
    workflowRunId?: string | null;
    status?: "pending" | "done" | "failed" | "undone" | "suggested";
  } = {},
) {
  const { log } = await store.insertActionLogIfNew({
    userId: overrides.userId ?? "user-1",
    automationId: "automation-1",
    workflowRunId:
      overrides.workflowRunId === undefined ? "run-1" : overrides.workflowRunId,
    stepId: "s1",
    action: overrides.action ?? "test.send",
    params: {},
    reason: "s1: send",
    status: overrides.status ?? "done",
    undoPayload: { to: "me@example.com" },
    idempotencyKey: `key-${Math.random()}`,
    error: null,
  });
  return log;
}

describe("undoStep", () => {
  it("calls action.undo and marks the log undone", async () => {
    const { deps, store, undo } = makeDeps();
    const log = await seedLog(store);

    const result = await undoStep(log.id, "user-1", deps);

    expect(result).toEqual({ actionLogId: log.id, alreadyUndone: false });
    expect(undo).toHaveBeenCalledTimes(1);
    expect(undo).toHaveBeenCalledWith(
      { to: "me@example.com" },
      expect.objectContaining({ userId: "user-1" }),
    );
    expect(store.logs[0].status).toBe("undone");
  });

  it("is idempotent when already undone", async () => {
    const { deps, store, undo } = makeDeps();
    const log = await seedLog(store, { status: "undone" });

    await expect(undoStep(log.id, "user-1", deps)).resolves.toEqual({
      actionLogId: log.id,
      alreadyUndone: true,
    });
    expect(undo).not.toHaveBeenCalled();
  });

  it("rejects another user's log", async () => {
    const { deps, store, undo } = makeDeps();
    const log = await seedLog(store, { userId: "someone-else" });

    await expect(undoStep(log.id, "user-1", deps)).rejects.toBeInstanceOf(
      ActionOwnershipError,
    );
    expect(undo).not.toHaveBeenCalled();
  });

  it("rejects v1 rows (no workflow_run_id)", async () => {
    const { deps, store } = makeDeps();
    const log = await seedLog(store, { workflowRunId: null });

    await expect(undoStep(log.id, "user-1", deps)).rejects.toBeInstanceOf(
      ActionStateError,
    );
  });

  it("rejects actions without an undo implementation", async () => {
    const { deps, store } = makeDeps();
    const log = await seedLog(store, { action: "test.fire" });

    await expect(undoStep(log.id, "user-1", deps)).rejects.toBeInstanceOf(
      ActionNotUndoableError,
    );
  });

  it("rejects rows that are not done", async () => {
    const { deps, store } = makeDeps();
    const log = await seedLog(store, { status: "pending" });

    await expect(undoStep(log.id, "user-1", deps)).rejects.toBeInstanceOf(
      ActionStateError,
    );
  });
});
