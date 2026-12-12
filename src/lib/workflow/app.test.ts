import { describe, expect, it } from "vitest";
import { z } from "zod";

import type { Database } from "@/lib/db";
import { coreIntegration } from "@/lib/integrations/core";
import {
  automationFieldsFromWorkflow,
  isWorkflowDocument,
  loadWorkflowForRun,
  parseStoredWorkflow,
  runForEvent,
} from "@/lib/workflow/app";
import { createRegistry } from "@/lib/workflow/registry";
import {
  createFakeWorkflowStore,
  createTestContext,
} from "@/lib/workflow/test-support";
import type { WorkflowRunRecord } from "@/lib/workflow/store";
import type { TriggerDef, Workflow } from "@/lib/workflow/types";

const WORKFLOW: Workflow = {
  version: 2,
  trigger: { type: "gmail.new_email", config: {} },
  steps: [{ id: "s1", type: "filter", input: {} }],
};

function database(rows: unknown[]): Database {
  return {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => rows,
        }),
      }),
    }),
  } as unknown as Database;
}

function run(overrides: Partial<WorkflowRunRecord> = {}): WorkflowRunRecord {
  return {
    id: "run-1",
    userId: "user-1",
    automationId: "automation-1",
    automationVersion: 2,
    triggerType: "gmail.new_email",
    eventId: "m1",
    event: {
      userId: "user-1",
      triggerType: "gmail.new_email",
      eventId: "m1",
      ref: { gmailId: "m1" },
      occurredAt: "2026-01-01T00:00:00.000Z",
    },
    mode: "approve",
    status: "waiting_approval",
    nextStep: 0,
    stepOutputs: {},
    steps: [],
    error: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    expiresAt: new Date("2026-02-01T00:00:00.000Z"),
    ...overrides,
  };
}

describe("parseStoredWorkflow", () => {
  it("accepts a v2 document", () => {
    expect(parseStoredWorkflow(WORKFLOW)).toEqual(WORKFLOW);
    expect(isWorkflowDocument(WORKFLOW)).toBe(true);
  });

  it("migrates a v1 rule", () => {
    const workflow = parseStoredWorkflow({
      trigger: { type: "new_email" },
      conditions: { all: [{ type: "from_domain", value: "acme.com" }] },
      actions: [{ type: "star" }],
    });

    expect(workflow.trigger).toEqual({
      type: "gmail.new_email",
      config: { from: "acme.com" },
    });
    expect(workflow.steps[0]).toMatchObject({ type: "gmail.star" });
  });

  it("throws a clear error for an unknown document", () => {
    expect(() => parseStoredWorkflow({ nope: true })).toThrow(
      /neither a v2 workflow nor a valid v1 rule/,
    );
  });
});

describe("loadWorkflowForRun", () => {
  it("loads and prepares the workflow for the run's automation version", async () => {
    const workflow = await loadWorkflowForRun(run(), {
      database: database([
        {
          user_id: "user-1",
          version: 2,
          compiled_rule: {
            version: 2,
            trigger: { type: "gmail.new_email", config: { from: "acme.com" } },
            steps: [{ id: "s1", type: "filter", input: {} }],
          },
        },
      ]),
    });

    expect(workflow.steps[0]).toMatchObject({ id: "trigger_filter" });
  });

  it("fails the resume when the automation version changed", async () => {
    await expect(
      loadWorkflowForRun(run(), {
        database: database([
          { user_id: "user-1", version: 3, compiled_rule: WORKFLOW },
        ]),
      }),
    ).rejects.toThrow(/changed since run/);
  });

  it("fails when the automation is missing or owned by another user", async () => {
    await expect(
      loadWorkflowForRun(run(), { database: database([]) }),
    ).rejects.toThrow(/was not found/);

    await expect(
      loadWorkflowForRun(run(), {
        database: database([
          { user_id: "user-2", version: 2, compiled_rule: WORKFLOW },
        ]),
      }),
    ).rejects.toThrow(/belongs to another user/);
  });
});

describe("automationFieldsFromWorkflow", () => {
  it("returns the compiled_rule and trigger_type for saving", () => {
    expect(automationFieldsFromWorkflow(WORKFLOW)).toEqual({
      compiled_rule: WORKFLOW,
      trigger_type: "gmail.new_email",
    });
  });
});

describe("runForEvent", () => {
  const trigger: TriggerDef = {
    type: "test.event",
    title: "Test",
    description: "test",
    configSchema: z.object({}),
    configFields: [],
    outputFields: [],
    hydrate: async () => ({}),
  };
  const registry = createRegistry([
    coreIntegration,
    {
      id: "test",
      title: "Test",
      description: "test",
      connection: "none",
      triggers: [trigger],
      actions: [],
    },
  ]);

  const event = {
    userId: "user-1",
    triggerType: "test.event",
    eventId: "event-1",
    ref: {},
    occurredAt: "2026-01-01T00:00:00.000Z",
  };

  it("refuses an event owned by another user", async () => {
    await expect(
      runForEvent(
        {
          id: "automation-1",
          userId: "user-2",
          version: 2,
          mode: "auto",
          workflow: {
            version: 2,
            trigger: { type: "test.event", config: {} },
            steps: [{ id: "s1", type: "filter", input: {} }],
          },
        },
        event,
        { registry, store: createFakeWorkflowStore() },
      ),
    ).rejects.toThrow(/another user/);
  });

  it("runs the workflow with the injected engine dependencies", async () => {
    const result = await runForEvent(
      {
        id: "automation-1",
        userId: "user-1",
        version: 2,
        mode: "auto",
        workflow: {
          version: 2,
          trigger: { type: "test.event", config: {} },
          steps: [{ id: "s1", type: "filter", input: {} }],
        },
      },
      event,
      {
        registry,
        store: createFakeWorkflowStore(),
        createContext: (params) => createTestContext(params),
      },
    );

    expect(result.status).toBe("completed");
    expect(result.steps[0]).toMatchObject({ status: "done" });
  });
});

describe("automationFieldsFromWorkflow (server-side validation on save)", () => {
  it("rejects a tampered workflow that templates a literal-only field", async () => {
    const { automationFieldsFromWorkflow, InvalidWorkflowError } = await import("./app");
    const tampered = {
      version: 2 as const,
      trigger: { type: "gmail.new_email", config: {} },
      steps: [
        {
          id: "s1",
          type: "gmail.add_label",
          input: { gmailId: "{{trigger.gmailId}}", label: "{{trigger.subject}}" },
        },
      ],
    };
    expect(() => automationFieldsFromWorkflow(tampered)).toThrow(InvalidWorkflowError);
  });

  it("accepts a valid workflow and derives trigger_type", async () => {
    const { automationFieldsFromWorkflow } = await import("./app");
    const ok = {
      version: 2 as const,
      trigger: { type: "gmail.new_email", config: {} },
      steps: [
        { id: "s1", type: "gmail.star", input: { gmailId: "{{trigger.gmailId}}" } },
      ],
    };
    expect(automationFieldsFromWorkflow(ok).trigger_type).toBe("gmail.new_email");
  });
});
