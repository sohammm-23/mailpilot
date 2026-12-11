import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { dryRunForUser, runWorkflowDryRun } from "@/lib/pipeline/services";
import { coreIntegration } from "@/lib/integrations/core";
import { createTestContext } from "@/lib/workflow/test-support";
import { createRegistry } from "@/lib/workflow/registry";
import type {
  Integration,
  JsonObject,
  TriggerDef,
  TriggerEvent,
  Workflow,
} from "@/lib/workflow/types";

const execute = vi.fn(async () => ({ output: {}, summary: "sent" }));

const sample = vi.fn(async (_ctx: unknown, limit: number): Promise<TriggerEvent[]> => {
  const events: TriggerEvent[] = [
    {
      userId: "user-1",
      triggerType: "test.event",
      eventId: "match-1",
      ref: { text: "match" },
      occurredAt: "2026-01-01T00:00:00.000Z",
    },
    {
      userId: "user-1",
      triggerType: "test.event",
      eventId: "skip-1",
      ref: { text: "skip" },
      occurredAt: "2026-01-01T00:00:01.000Z",
    },
  ];
  return events.slice(0, limit);
});

const trigger: TriggerDef = {
  type: "test.event",
  title: "Test event",
  description: "test",
  configSchema: z.object({}),
  configFields: [],
  outputFields: [{ name: "text", type: "string", description: "text" }],
  sample,
  hydrate: async (event) => ({
    text: event.ref.text,
    gmailId: event.eventId,
    from: "Ana <ana@acme.com>",
    subject: "Hello",
  }),
};

const integration: Integration = {
  id: "test",
  title: "Test",
  description: "test",
  connection: "none",
  triggers: [trigger],
  actions: [
    {
      type: "test.send",
      title: "Send",
      description: "send",
      inputSchema: z.object({}) as unknown as z.ZodType<JsonObject>,
      inputFields: [],
      outputFields: [],
      sideEffect: true,
      undoable: false,
      execute,
    },
  ],
};

const registry = createRegistry([coreIntegration, integration]);

function workflow(): Workflow {
  return {
    version: 2,
    trigger: { type: "test.event", config: {} },
    steps: [
      {
        id: "s1",
        type: "filter",
        input: {
          all: [{ left: "{{trigger.text}}", op: "eq", right: "match" }],
        },
      },
      { id: "s2", type: "test.send", input: {} },
    ],
  };
}

describe("runWorkflowDryRun", () => {
  it("samples the trigger, never executes side effects, and excludes stopped runs", async () => {
    const result = await runWorkflowDryRun("user-1", workflow(), {
      registry,
      createContext: (params) => createTestContext(params),
      limit: 25,
    });

    expect(result.scanned).toBe(2);
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0]).toMatchObject({
      gmailId: "match-1",
      from: "Ana <ana@acme.com>",
      subject: "Hello",
      actions: ["would run Send"],
    });
    expect(execute).not.toHaveBeenCalled();
    expect(sample).toHaveBeenCalledWith(expect.anything(), 25);
  });

  it("returns a clear message when the trigger cannot be sampled", async () => {
    const noSampleIntegration: Integration = {
      ...integration,
      triggers: [{ ...trigger, sample: undefined }],
    };
    const noSampleRegistry = createRegistry([noSampleIntegration]);

    const result = await runWorkflowDryRun("user-1", workflow(), {
      registry: noSampleRegistry,
      createContext: (params) => createTestContext(params),
    });

    expect(result).toMatchObject({
      scanned: 0,
      matches: [],
      skipped: 0,
      message: "This trigger can't be tested on past data.",
    });
  });

  it("routes a v2 workflow through dryRunForUser (and reports unsampleable triggers)", async () => {
    const result = await dryRunForUser("user-1", {
      version: 2,
      trigger: { type: "calendar.event_created", config: {} },
      steps: [{ id: "s1", type: "filter", input: {} }],
    });

    expect(result.message).toMatch(/can't be tested on past data/);
  });
});
