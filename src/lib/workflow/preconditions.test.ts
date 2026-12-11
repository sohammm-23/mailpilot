import type { gmail_v1 } from "googleapis";
import { describe, expect, it } from "vitest";

import { getRegistry } from "@/lib/workflow/app";
import {
  prepareWorkflowForRun,
  TRIGGER_FILTER_STEP_ID,
  triggerPreconditions,
} from "@/lib/workflow/preconditions";
import { runWorkflow } from "@/lib/workflow/runner";
import {
  createFakeWorkflowStore,
  createTestContext,
} from "@/lib/workflow/test-support";
import type {
  TriggerEvent,
  JsonObject,
  StepContext,
  Workflow,
} from "@/lib/workflow/types";

function b64(text: string): string {
  return Buffer.from(text, "utf8").toString("base64url");
}

function fakeGmail(): gmail_v1.Gmail {
  const message: gmail_v1.Schema$Message = {
    id: "m1",
    threadId: "t1",
    internalDate: String(Date.UTC(2026, 0, 1)),
    snippet: "hello",
    labelIds: ["INBOX", "UNREAD"],
    payload: {
      mimeType: "text/plain",
      headers: [
        { name: "From", value: "Ana <ana@acme.com>" },
        { name: "To", value: "me@example.com" },
        { name: "Subject", value: "Invoice attached" },
      ],
      body: { data: b64("body text") },
    },
  };

  return {
    users: {
      messages: {
        get: async () => ({ data: message }),
      },
      labels: {
        list: async () => ({
          data: {
            labels: [
              { id: "INBOX", name: "INBOX", type: "system" },
              { id: "UNREAD", name: "UNREAD", type: "system" },
            ],
          },
        }),
      },
    },
  } as unknown as gmail_v1.Gmail;
}

function workflow(config: JsonObject): Workflow {
  return {
    version: 2,
    trigger: { type: "gmail.new_email", config },
    steps: [
      {
        id: "s1",
        type: "gmail.star",
        input: { gmailId: "{{trigger.gmailId}}" },
      },
    ],
  };
}

const EVENT: TriggerEvent = {
  userId: "user-1",
  triggerType: "gmail.new_email",
  eventId: "m1",
  ref: { gmailId: "m1" },
  occurredAt: "2026-01-01T00:00:00.000Z",
};

describe("trigger preconditions", () => {
  it("returns no conditions for an empty config", () => {
    expect(triggerPreconditions(workflow({}))).toEqual([]);
    expect(prepareWorkflowForRun(workflow({}))).toEqual(workflow({}));
  });

  it("maps new_email config to filter conditions", () => {
    const conditions = triggerPreconditions(
      workflow({
        from: "acme.com",
        subjectContains: "invoice",
        label: "Finance",
        hasAttachment: true,
      }),
    );

    expect(conditions).toEqual([
      { left: "{{trigger.fromAddress}}", op: "contains", right: "acme.com" },
      { left: "{{trigger.subject}}", op: "contains", right: "invoice" },
      { left: "{{trigger.labels}}", op: "contains", right: "Finance" },
      { left: "{{trigger.hasAttachment}}", op: "is_true" },
    ]);
  });

  it("prepends one filter step and is idempotent", () => {
    const prepared = prepareWorkflowForRun(workflow({ from: "acme.com" }));

    expect(prepared.steps[0]).toMatchObject({
      id: TRIGGER_FILTER_STEP_ID,
      type: "filter",
    });
    expect(prepared.steps).toHaveLength(2);

    const again = prepareWorkflowForRun(prepared);
    expect(again.steps).toHaveLength(2);
    expect(again).toBe(prepared);
  });

  it("stops the run before side effects when the hydrated message fails the config filter", async () => {
    const gmail = fakeGmail();
    const result = await runWorkflow(
      {
        workflow: prepareWorkflowForRun(workflow({ from: "other.com" })),
        event: EVENT,
        automation: { id: "automation-1", version: 1, mode: "auto" },
        dryRun: true,
      },
      {
        registry: getRegistry(),
        store: createFakeWorkflowStore(),
        createContext: (params) =>
          createTestContext({
            ...params,
            get: (async () => ({
              gmail,
              calendar: {},
            })) as unknown as StepContext["get"],
          }),
      },
    );

    expect(result.status).toBe("stopped");
    expect(result.steps.map((step) => step.stepId)).toEqual([
      TRIGGER_FILTER_STEP_ID,
    ]);
    expect(result.steps[0].status).toBe("stopped");
  });

  it("continues when the hydrated message matches the config filter", async () => {
    const gmail = fakeGmail();
    const result = await runWorkflow(
      {
        workflow: prepareWorkflowForRun(workflow({ from: "acme.com" })),
        event: EVENT,
        automation: { id: "automation-1", version: 1, mode: "auto" },
        dryRun: true,
      },
      {
        registry: getRegistry(),
        store: createFakeWorkflowStore(),
        createContext: (params) =>
          createTestContext({
            ...params,
            get: (async () => ({
              gmail,
              calendar: {},
            })) as unknown as StepContext["get"],
          }),
      },
    );

    expect(result.status).toBe("completed");
    expect(result.steps.map((step) => step.status)).toEqual([
      "done",
      "suggested",
    ]);
  });
});
