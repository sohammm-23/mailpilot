import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { coreIntegration } from "@/lib/integrations/core";
import { LLMRateLimitError } from "@/lib/llm/types";
import { createRegistry, type WorkflowRegistry } from "@/lib/workflow/registry";
import {
  buildStepIdempotencyKey,
  resumeAfterApproval,
  runWorkflow,
  type WorkflowRunnerDeps,
} from "@/lib/workflow/runner";
import type { WorkflowStore } from "@/lib/workflow/store";
import {
  createFakeWorkflowStore,
  createTestContext,
  TEST_NOW,
} from "@/lib/workflow/test-support";
import type {
  ActionDef,
  Integration,
  JsonObject,
  TriggerDef,
  TriggerEvent,
  Workflow,
  WorkflowStep,
} from "@/lib/workflow/types";

const EVENT: TriggerEvent = {
  userId: "user-1",
  triggerType: "test.event",
  eventId: "event-1",
  ref: { id: "ref-1" },
  occurredAt: "2026-01-01T11:59:00.000Z",
};

function asJsonSchema(schema: z.ZodType): z.ZodType<JsonObject> {
  return schema as unknown as z.ZodType<JsonObject>;
}

type Harness = {
  registry: WorkflowRegistry;
  hydrate: ReturnType<typeof vi.fn>;
  logExecute: ReturnType<typeof vi.fn>;
  sendExecute: ReturnType<typeof vi.fn>;
  sendUndo: ReturnType<typeof vi.fn>;
  llmExecute: ReturnType<typeof vi.fn>;
  strictExecute: ReturnType<typeof vi.fn>;
};

function makeHarness(): Harness {
  const hydrate = vi.fn(async () => ({
    text: "Rs 349 debited at Swiggy",
    amount: 349,
    merchant: "Swiggy",
    from: "alerts@hdfc.com",
  }));

  const logExecute = vi.fn(async (input: JsonObject) => ({
    output: { logged: input.value ?? null },
    summary: "logged",
  }));

  const sendExecute = vi.fn(async (input: JsonObject) => ({
    output: { to: input.to ?? null },
    summary: `sent to ${String(input.to)}`,
    undoPayload: { to: input.to ?? null },
  }));

  const sendUndo = vi.fn(async () => undefined);

  const llmExecute = vi.fn(async () => {
    throw new LLMRateLimitError("429 rate limited");
  });

  const strictExecute = vi.fn(async () => ({
    output: { ok: true },
    summary: "strict",
  }));

  const trigger: TriggerDef = {
    type: "test.event",
    title: "Test event",
    description: "test trigger",
    configSchema: z.object({}),
    configFields: [],
    outputFields: [{ name: "text", type: "string", description: "text" }],
    hydrate,
  };

  const logAction: ActionDef = {
    type: "test.log",
    title: "Log",
    description: "log it",
    inputSchema: asJsonSchema(z.object({ value: z.unknown().optional() })),
    inputFields: [],
    outputFields: [],
    sideEffect: false,
    undoable: false,
    execute: logExecute,
  };

  const sendAction: ActionDef = {
    type: "test.send",
    title: "Send",
    description: "send it",
    inputSchema: asJsonSchema(z.object({ to: z.string() })),
    inputFields: [
      { name: "to", type: "string", description: "recipient", literalOnly: true },
    ],
    outputFields: [],
    sideEffect: true,
    undoable: true,
    execute: sendExecute,
    undo: sendUndo,
  };

  const llmAction: ActionDef = {
    type: "test.llm",
    title: "LLM",
    description: "call the LLM",
    inputSchema: asJsonSchema(z.object({})),
    inputFields: [],
    outputFields: [],
    sideEffect: false,
    undoable: false,
    execute: llmExecute,
  };

  const strictAction: ActionDef = {
    type: "test.strict",
    title: "Strict",
    description: "requires a string",
    inputSchema: asJsonSchema(z.object({ required: z.string() })),
    inputFields: [],
    outputFields: [],
    sideEffect: false,
    undoable: false,
    execute: strictExecute,
  };

  const integration: Integration = {
    id: "test",
    title: "Test",
    description: "test integration",
    connection: "none",
    triggers: [trigger],
    actions: [logAction, sendAction, llmAction, strictAction],
  };

  return {
    registry: createRegistry([coreIntegration, integration]),
    hydrate,
    logExecute,
    sendExecute,
    sendUndo,
    llmExecute,
    strictExecute,
  };
}

function makeDeps(
  registry: WorkflowRegistry,
  store: WorkflowStore,
): WorkflowRunnerDeps {
  return {
    registry,
    store,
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
}

function workflow(steps: WorkflowStep[]): Workflow {
  return { version: 2, trigger: { type: "test.event", config: {} }, steps };
}

function automation(mode: "suggest" | "approve" | "auto") {
  return { id: "automation-1", version: 3, mode };
}

describe("buildStepIdempotencyKey", () => {
  it("is sha256(user:automation:event:step)", () => {
    const key = buildStepIdempotencyKey("u1", "a1", "e1", "s1");
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(key).toBe(buildStepIdempotencyKey("u1", "a1", "e1", "s1"));
    expect(key).not.toBe(buildStepIdempotencyKey("u1", "a1", "e1", "s2"));
  });
});

describe("dry runs", () => {
  it("executes non-side-effect steps but never side effects or the store", async () => {
    const harness = makeHarness();
    const store = createFakeWorkflowStore();
    const deps = makeDeps(harness.registry, store);
    const createSpy = vi.spyOn(store, "createRunIfNew");
    const updateSpy = vi.spyOn(store, "updateRun");
    const logSpy = vi.spyOn(store, "insertActionLogIfNew");
    const approvalSpy = vi.spyOn(store, "insertApproval");

    const result = await runWorkflow(
      {
        workflow: workflow([
          { id: "s1", type: "test.log", input: { value: "{{trigger.text}}" } },
          { id: "s2", type: "test.send", input: { to: "me@example.com" } },
        ]),
        event: EVENT,
        automation: automation("auto"),
        dryRun: true,
      },
      deps,
    );

    expect(result.status).toBe("completed");
    expect(result.steps.map((step) => step.status)).toEqual([
      "done",
      "suggested",
    ]);
    expect(harness.logExecute).toHaveBeenCalledTimes(1);
    expect(harness.sendExecute).not.toHaveBeenCalled();

    expect(createSpy).not.toHaveBeenCalled();
    expect(updateSpy).not.toHaveBeenCalled();
    expect(logSpy).not.toHaveBeenCalled();
    expect(approvalSpy).not.toHaveBeenCalled();
    expect(store.runs).toHaveLength(0);
    expect(store.logs).toHaveLength(0);
  });
});

describe("suggest mode", () => {
  it("refuses a stored workflow whose literal-only field was templated (tampering)", async () => {
    const harness = makeHarness();
    const store = createFakeWorkflowStore();
    const deps = makeDeps(harness.registry, store);

    const result = await runWorkflow(
      {
        workflow: workflow([
          { id: "s1", type: "test.send", input: { to: "{{trigger.from}}" } },
        ]),
        event: EVENT,
        automation: automation("auto"),
      },
      deps,
    );

    expect(result.status).toBe("failed");
    expect(result.steps[0]?.error ?? "").toContain("literal");
    expect(harness.sendExecute).not.toHaveBeenCalled();
  });

  it("logs side effects as suggested without executing them", async () => {
    const harness = makeHarness();
    const store = createFakeWorkflowStore();

    const result = await runWorkflow(
      {
        workflow: workflow([
          { id: "s1", type: "test.log", input: {} },
          { id: "s2", type: "test.send", input: { to: "me@example.com" } },
        ]),
        event: EVENT,
        automation: automation("suggest"),
      },
      makeDeps(harness.registry, store),
    );

    expect(result.status).toBe("completed");
    expect(result.steps.map((step) => step.status)).toEqual([
      "done",
      "suggested",
    ]);
    expect(harness.sendExecute).not.toHaveBeenCalled();
    expect(store.logs).toHaveLength(1);
    expect(store.logs[0]).toMatchObject({
      status: "suggested",
      stepId: "s2",
      action: "test.send",
      undoPayload: null,
    });
    expect(store.approvals).toHaveLength(0);
  });
});

describe("approve mode", () => {
  it("pauses before the first side effect with a pending log and approval", async () => {
    const harness = makeHarness();
    const store = createFakeWorkflowStore();

    const result = await runWorkflow(
      {
        workflow: workflow([
          { id: "s1", type: "test.log", input: {} },
          { id: "s2", type: "test.send", input: { to: "me@example.com" } },
          { id: "s3", type: "test.log", input: {} },
        ]),
        event: EVENT,
        automation: automation("approve"),
      },
      makeDeps(harness.registry, store),
    );

    expect(result.status).toBe("waiting_approval");
    expect(result.steps.map((step) => step.status)).toEqual([
      "done",
      "waiting_approval",
    ]);
    expect(harness.sendExecute).not.toHaveBeenCalled();

    expect(store.logs).toHaveLength(1);
    expect(store.logs[0]).toMatchObject({
      status: "pending",
      stepId: "s2",
      action: "test.send",
    });
    expect(store.approvals).toHaveLength(1);
    expect(store.approvals[0].actionLogId).toBe(store.logs[0].id);

    const run = store.runs[0];
    expect(run.status).toBe("waiting_approval");
    expect(run.nextStep).toBe(1);
    expect(run.steps.map((step) => step.status)).toEqual([
      "done",
      "waiting_approval",
    ]);

    // The hydrated trigger output is never persisted.
    expect(run.stepOutputs.s1).toEqual({ logged: null });
    expect(Object.keys(run.stepOutputs)).not.toContain("trigger");
    expect(run.event).toEqual(EVENT);
    expect(run.expiresAt.getTime()).toBe(
      TEST_NOW.getTime() + 30 * 24 * 60 * 60 * 1000,
    );
  });

  it("executes the step on approval, then pauses again for the next side effect", async () => {
    const harness = makeHarness();
    const store = createFakeWorkflowStore();
    const wf = workflow([
      { id: "s1", type: "test.send", input: { to: "one@example.com" } },
      { id: "s2", type: "test.send", input: { to: "two@example.com" } },
    ]);

    const first = await runWorkflow(
      { workflow: wf, event: EVENT, automation: automation("approve") },
      makeDeps(harness.registry, store),
    );
    const firstLogId = first.steps[0].actionLogId;
    expect(firstLogId).toBeTruthy();

    const deps = {
      ...makeDeps(harness.registry, store),
      loadWorkflow: async () => wf,
    };

    const second = await resumeAfterApproval(firstLogId!, "approved", deps);
    expect(second.status).toBe("waiting_approval");
    expect(harness.sendExecute).toHaveBeenCalledTimes(1);
    expect(harness.sendExecute.mock.calls[0]).toEqual([
      expect.objectContaining({ to: "one@example.com" }),
      expect.anything(),
    ]);
    expect(second.steps.map((step) => step.status)).toEqual([
      "done",
      "waiting_approval",
    ]);

    const secondLogId = second.steps[1].actionLogId;
    expect(store.logs).toHaveLength(2);
    expect(store.logs[0].status).toBe("done");
    expect(store.logs[1].status).toBe("pending");
    expect(store.approvals).toHaveLength(2);

    const third = await resumeAfterApproval(secondLogId!, "approved", deps);
    expect(third.status).toBe("completed");
    expect(harness.sendExecute).toHaveBeenCalledTimes(2);
    expect(third.steps.map((step) => step.status)).toEqual(["done", "done"]);
    expect(store.logs[1].status).toBe("done");
    expect(store.runs[0].status).toBe("completed");
  });

  it("stops the run and fails the step when rejected", async () => {
    const harness = makeHarness();
    const store = createFakeWorkflowStore();
    const wf = workflow([
      { id: "s1", type: "test.send", input: { to: "one@example.com" } },
    ]);

    const paused = await runWorkflow(
      { workflow: wf, event: EVENT, automation: automation("approve") },
      makeDeps(harness.registry, store),
    );
    const logId = paused.steps[0].actionLogId!;

    const result = await resumeAfterApproval(logId, "rejected", {
      ...makeDeps(harness.registry, store),
      loadWorkflow: async () => wf,
    });

    expect(result.status).toBe("stopped");
    expect(result.steps[0]).toMatchObject({
      status: "failed",
      error: "rejected by user",
    });
    expect(harness.sendExecute).not.toHaveBeenCalled();
    expect(store.logs[0]).toMatchObject({
      status: "failed",
      error: "rejected by user",
    });
    expect(store.runs[0].status).toBe("stopped");
  });

  it("refuses a conflicting decision once an approval is decided", async () => {
    const harness = makeHarness();
    const store = createFakeWorkflowStore();
    const wf = workflow([
      { id: "s1", type: "test.send", input: { to: "one@example.com" } },
      { id: "s2", type: "test.send", input: { to: "two@example.com" } },
    ]);
    const paused = await runWorkflow(
      { workflow: wf, event: EVENT, automation: automation("approve") },
      makeDeps(harness.registry, store),
    );
    const logId = paused.steps[0].actionLogId!;
    const deps = {
      ...makeDeps(harness.registry, store),
      loadWorkflow: async () => wf,
    };

    // Approving the first step pauses again before the second one.
    await resumeAfterApproval(logId, "approved", deps);

    await expect(
      resumeAfterApproval(logId, "rejected", deps),
    ).rejects.toThrow('Approval was already decided as "approved"');
  });
});

describe("auto mode", () => {
  it("executes and stores the undo payload", async () => {
    const harness = makeHarness();
    const store = createFakeWorkflowStore();

    const result = await runWorkflow(
      {
        workflow: workflow([
          { id: "s1", type: "test.send", input: { to: "alerts@hdfc.com" } },
        ]),
        event: EVENT,
        automation: automation("auto"),
      },
      makeDeps(harness.registry, store),
    );

    expect(result.status).toBe("completed");
    expect(harness.sendExecute).toHaveBeenCalledWith(
      { to: "alerts@hdfc.com" },
      expect.anything(),
    );
    expect(store.logs[0]).toMatchObject({
      status: "done",
      undoPayload: { to: "alerts@hdfc.com" },
      error: null,
    });
    expect(result.steps[0].output).toEqual({ to: "alerts@hdfc.com" });
  });

  it("does not re-execute a completed run for the same event", async () => {
    const harness = makeHarness();
    const store = createFakeWorkflowStore();
    const params = {
      workflow: workflow([
        { id: "s1", type: "test.send", input: { to: "me@example.com" } },
      ]),
      event: EVENT,
      automation: automation("auto"),
    };
    const deps = makeDeps(harness.registry, store);

    const first = await runWorkflow(params, deps);
    const second = await runWorkflow(params, deps);

    expect(first.status).toBe("completed");
    expect(second).toEqual(first);
    expect(harness.sendExecute).toHaveBeenCalledTimes(1);
    expect(harness.hydrate).toHaveBeenCalledTimes(1);
    expect(store.runs).toHaveLength(1);
    expect(store.logs).toHaveLength(1);
  });
});

describe("step guards and filters", () => {
  it("skips a step whose `when` fails but keeps going", async () => {
    const harness = makeHarness();
    const store = createFakeWorkflowStore();

    const result = await runWorkflow(
      {
        workflow: workflow([
          {
            id: "s1",
            type: "test.log",
            input: {},
            when: [{ left: "{{trigger.amount}}", op: "gt", right: 1000 }],
          },
          { id: "s2", type: "test.log", input: {} },
        ]),
        event: EVENT,
        automation: automation("auto"),
      },
      makeDeps(harness.registry, store),
    );

    expect(result.status).toBe("completed");
    expect(result.steps.map((step) => step.status)).toEqual([
      "skipped",
      "done",
    ]);
    expect(harness.logExecute).toHaveBeenCalledTimes(1);
  });

  it("stops the workflow when a filter fails", async () => {
    const harness = makeHarness();
    const store = createFakeWorkflowStore();

    const result = await runWorkflow(
      {
        workflow: workflow([
          {
            id: "s1",
            type: "filter",
            input: {
              all: [{ left: "{{trigger.amount}}", op: "gt", right: 1000 }],
            },
          },
          { id: "s2", type: "test.send", input: { to: "me@example.com" } },
        ]),
        event: EVENT,
        automation: automation("auto"),
      },
      makeDeps(harness.registry, store),
    );

    expect(result.status).toBe("stopped");
    expect(result.steps).toHaveLength(1);
    expect(result.steps[0]).toMatchObject({
      status: "stopped",
      output: { passed: false },
    });
    expect(harness.sendExecute).not.toHaveBeenCalled();
    expect(store.runs[0].status).toBe("stopped");
    expect(store.runs[0].nextStep).toBe(1);
  });

  it("continues when a filter passes", async () => {
    const harness = makeHarness();
    const store = createFakeWorkflowStore();

    const result = await runWorkflow(
      {
        workflow: workflow([
          {
            id: "s1",
            type: "filter",
            input: {
              all: [{ left: "{{trigger.amount}}", op: "gt", right: 0 }],
            },
          },
          { id: "s2", type: "test.log", input: {} },
        ]),
        event: EVENT,
        automation: automation("auto"),
      },
      makeDeps(harness.registry, store),
    );

    expect(result.status).toBe("completed");
    expect(result.steps.map((step) => step.status)).toEqual(["done", "done"]);
  });
});

describe("input validation", () => {
  it("fails the step and the run when resolved input is invalid", async () => {
    const harness = makeHarness();
    const store = createFakeWorkflowStore();

    const result = await runWorkflow(
      {
        workflow: workflow([
          { id: "s1", type: "test.strict", input: {} },
          { id: "s2", type: "test.log", input: {} },
        ]),
        event: EVENT,
        automation: automation("auto"),
      },
      makeDeps(harness.registry, store),
    );

    expect(result.status).toBe("failed");
    expect(result.steps).toHaveLength(1);
    expect(result.steps[0]).toMatchObject({
      stepId: "s1",
      status: "failed",
    });
    expect(result.steps[0].error).toContain("invalid input for test.strict");
    expect(harness.strictExecute).not.toHaveBeenCalled();
    expect(harness.logExecute).not.toHaveBeenCalled();
    expect(store.runs[0].status).toBe("failed");
  });
});

describe("LLM failures", () => {
  it("propagates and leaves the run running at the failing step", async () => {
    const harness = makeHarness();
    const store = createFakeWorkflowStore();
    const deps = makeDeps(harness.registry, store);
    const wf = workflow([
      { id: "s1", type: "test.llm", input: {} },
      { id: "s2", type: "test.log", input: {} },
    ]);
    const params = {
      workflow: wf,
      event: EVENT,
      automation: automation("auto"),
    };

    harness.llmExecute
      .mockRejectedValueOnce(new LLMRateLimitError("429"))
      .mockResolvedValueOnce({ output: { ok: true }, summary: "llm ok" });

    await expect(runWorkflow(params, deps)).rejects.toBeInstanceOf(
      LLMRateLimitError,
    );

    const failedRun = store.runs[0];
    expect(failedRun.status).toBe("running");
    expect(failedRun.nextStep).toBe(0);
    expect(failedRun.steps).toHaveLength(0);

    const retried = await runWorkflow(params, deps);

    expect(retried.status).toBe("completed");
    expect(harness.llmExecute).toHaveBeenCalledTimes(2);
    expect(harness.logExecute).toHaveBeenCalledTimes(1);
    expect(retried.steps.map((step) => step.stepId)).toEqual(["s1", "s2"]);
  });

  it("propagates a provider error for a side-effect step without marking it done", async () => {
    const harness = makeHarness();
    const store = createFakeWorkflowStore();
    harness.sendExecute.mockRejectedValueOnce(new LLMRateLimitError("429"));
    const deps = makeDeps(harness.registry, store);

    await expect(
      runWorkflow(
        {
          workflow: workflow([
            { id: "s1", type: "test.send", input: { to: "me@example.com" } },
          ]),
          event: EVENT,
          automation: automation("auto"),
        },
        deps,
      ),
    ).rejects.toBeInstanceOf(LLMRateLimitError);

    expect(store.logs[0].status).toBe("pending");
    expect(store.runs[0].status).toBe("running");
    expect(store.runs[0].nextStep).toBe(0);
  });
});

describe("resume", () => {
  it("continues a running run from next_step and returns terminal runs as-is", async () => {
    const harness = makeHarness();
    const store = createFakeWorkflowStore();
    const deps = makeDeps(harness.registry, store);

    const created = await store.createRunIfNew({
      userId: EVENT.userId,
      automationId: "automation-1",
      automationVersion: 3,
      triggerType: "test.event",
      eventId: EVENT.eventId,
      event: EVENT,
      mode: "auto",
      nextStep: 1,
      stepOutputs: { s1: { value: 1 } },
      steps: [
        {
          stepId: "s1",
          type: "test.log",
          status: "done",
          summary: "logged",
          output: { value: 1 },
        },
      ],
      expiresAt: new Date(TEST_NOW.getTime() + 1000),
    });

    const result = await runWorkflow(
      {
        workflow: workflow([
          { id: "s1", type: "test.log", input: {} },
          { id: "s2", type: "test.log", input: {} },
        ]),
        event: EVENT,
        automation: automation("auto"),
        resume: { runId: created.run.id },
      },
      deps,
    );

    expect(result.status).toBe("completed");
    expect(harness.logExecute).toHaveBeenCalledTimes(1);
    expect(result.steps.map((step) => step.stepId)).toEqual(["s1", "s2"]);
  });
});
