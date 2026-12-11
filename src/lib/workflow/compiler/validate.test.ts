import { describe, expect, it } from "vitest";

import type { JsonObject, Workflow, WorkflowStep } from "@/lib/workflow/types";
import { validateWorkflow } from "@/lib/workflow/compiler/validate";
import { fixtureIntegrations } from "@/lib/workflow/compiler/test-fixtures";

const integrations = fixtureIntegrations();

function workflow(
  steps: WorkflowStep[],
  trigger: { type: string; config: JsonObject } = {
    type: "gmail.new_email",
    config: {},
  },
): Workflow {
  return { version: 2, trigger, steps };
}

function errorsOf(candidate: Workflow): string {
  const result = validateWorkflow(candidate, integrations);
  if (result.ok) {
    throw new Error("expected validation to fail");
  }
  return result.errors.join("\n");
}

const bankSmsWorkflow = workflow(
  [
    {
      id: "s1",
      type: "ai.extract",
      input: {
        fields: [
          { name: "amount", type: "number", description: "amount debited" },
          { name: "merchant", type: "string", description: "who was paid" },
        ],
        text: "{{trigger.text}}",
      },
    },
    {
      id: "s2",
      type: "filter",
      input: { all: [{ left: "{{s1.amount}}", op: "gt", right: 0 }] },
    },
    {
      id: "s3",
      type: "sheets.append_row",
      input: {
        sheet: "Expenses",
        values: ["{{trigger.receivedAt}}", "{{s1.merchant}}", "{{s1.amount}}"],
      },
    },
    {
      id: "s4",
      type: "push.notify",
      input: { title: "Expense", body: "₹{{s1.amount}} at {{s1.merchant}}" },
    },
  ],
  { type: "ios.message_received", config: {} },
);

describe("validateWorkflow — happy path", () => {
  it("accepts a bank SMS → extract → filter → sheet → push workflow", () => {
    expect(validateWorkflow(bankSmsWorkflow, integrations)).toEqual({ ok: true });
  });

  it("accepts a template referencing an object path and dynamic ai.extract fields", () => {
    const candidate = workflow([
      {
        id: "s1",
        type: "calendar.create_event",
        input: {
          title: "Standup",
          start: "2026-01-01",
          end: "2026-01-01",
          allDay: true,
        },
      },
      {
        id: "s2",
        type: "push.notify",
        input: { title: "Event", body: "{{s1.event.id}}" },
      },
    ]);
    expect(validateWorkflow(candidate, integrations)).toEqual({ ok: true });
  });
});

describe("validateWorkflow — trigger", () => {
  it("rejects an unknown trigger type", () => {
    const errors = errorsOf(
      workflow([{ id: "s1", type: "gmail.star", input: {} }], {
        type: "gmail.new_mail",
        config: {},
      }),
    );
    expect(errors).toContain('unknown trigger type "gmail.new_mail"');
  });

  it("rejects a trigger config that does not match its schema", () => {
    const errors = errorsOf(
      workflow(
        [{ id: "s1", type: "push.notify", input: { title: "x", body: "y" } }],
        { type: "schedule.cron", config: { cron: 5 } },
      ),
    );
    expect(errors).toContain("trigger.config.cron");
    expect(errors).toContain("expected string");
  });
});

describe("validateWorkflow — steps", () => {
  it("rejects an unknown step type", () => {
    const errors = errorsOf(
      workflow([{ id: "s1", type: "sheets.append", input: {} }]),
    );
    expect(errors).toContain('unknown step type "sheets.append"');
  });

  it("requires sequential step ids", () => {
    const errors = errorsOf(
      workflow([
        { id: "s1", type: "gmail.star", input: {} },
        { id: "s3", type: "gmail.star", input: {} },
      ]),
    );
    expect(errors).toContain("step ids must be s1..s2 in order");
  });

  it("rejects duplicate step ids", () => {
    const errors = errorsOf(
      workflow([
        { id: "s1", type: "gmail.star", input: {} },
        { id: "s1", type: "gmail.star", input: {} },
      ]),
    );
    expect(errors).toContain("step ids must be s1..s2 in order");
  });

  it("rejects missing required and unknown input fields", () => {
    const errors = errorsOf(
      workflow([
        {
          id: "s1",
          type: "ai.summarize",
          input: { bad: "x" },
        },
      ]),
    );
    expect(errors).toContain('missing required field "text"');
    expect(errors).toContain('unknown field "bad"');
  });

  it("rejects a forward reference", () => {
    const errors = errorsOf(
      workflow([
        {
          id: "s1",
          type: "push.notify",
          input: { title: "x", body: "{{s2.summary}}" },
        },
        { id: "s2", type: "ai.summarize", input: { text: "hello" } },
      ]),
    );
    expect(errors).toContain("s2 is a later step");
  });

  it("rejects an unknown step reference", () => {
    const errors = errorsOf(
      workflow([
        {
          id: "s1",
          type: "push.notify",
          input: { title: "x", body: "{{s9.summary}}" },
        },
      ]),
    );
    expect(errors).toContain('unknown step "s9"');
  });

  it("rejects an unknown output field", () => {
    const errors = errorsOf(
      workflow([
        {
          id: "s1",
          type: "push.notify",
          input: { title: "x", body: "{{trigger.boddy}}" },
        },
      ]),
    );
    expect(errors).toContain('has no output field "boddy"');
  });

  it("rejects unknown dynamic ai.extract output fields", () => {
    const errors = errorsOf(
      workflow([
        {
          id: "s1",
          type: "ai.extract",
          input: {
            fields: [{ name: "amount", type: "number", description: "amount" }],
            text: "{{trigger.body}}",
          },
        },
        {
          id: "s2",
          type: "push.notify",
          input: { title: "x", body: "{{s1.total}}" },
        },
      ]),
    );
    expect(errors).toContain('step s1 has no output field "total"');
  });

  it("validates when-guard references against earlier steps only", () => {
    const errors = errorsOf(
      workflow([
        {
          id: "s1",
          type: "gmail.star",
          input: {},
          when: [{ left: "{{s2.amount}}", op: "gt", right: 0 }],
        },
        {
          id: "s2",
          type: "ai.extract",
          input: {
            fields: [{ name: "amount", type: "number", description: "amount" }],
            text: "{{trigger.body}}",
          },
        },
      ]),
    );
    expect(errors).toContain("s1.when[0].left");
    expect(errors).toContain("s2 is a later step");
  });
});

describe("validateWorkflow — templates", () => {
  it("rejects malformed templates", () => {
    const errors = errorsOf(
      workflow([
        {
          id: "s1",
          type: "push.notify",
          input: { title: "x", body: "{{email.subject}}" },
        },
      ]),
    );
    expect(errors).toContain("malformed template");
    expect(errors).toContain("{{email.subject}}");
  });

  it("rejects unclosed templates", () => {
    const errors = errorsOf(
      workflow([
        {
          id: "s1",
          type: "push.notify",
          input: { title: "x", body: "{{trigger.subject" },
        },
      ]),
    );
    expect(errors).toContain("unclosed template");
  });

  it("rejects nested paths on non-object fields", () => {
    const errors = errorsOf(
      workflow([
        {
          id: "s1",
          type: "push.notify",
          input: { title: "x", body: "{{trigger.labels.0}}" },
        },
      ]),
    );
    expect(errors).toContain("nested paths are only allowed");
    expect(errors).toContain("labels");
  });

  it("rejects templates in literalOnly inputs", () => {
    const errors = errorsOf(
      workflow([
        {
          id: "s1",
          type: "sheets.append_row",
          input: { sheet: "{{trigger.subject}}", values: ["x"] },
        },
      ]),
    );
    expect(errors).toContain("must be a literal value");
  });

  it("checks condition left refs", () => {
    const errors = errorsOf(
      workflow([
        {
          id: "s1",
          type: "filter",
          input: {
            all: [{ left: "{{trigger.nope}}", op: "eq", right: "x" }],
          },
        },
      ]),
    );
    expect(errors).toContain('has no output field "nope"');
  });
});

describe("validateWorkflow — typed input schemas", () => {
  it("substitutes a number placeholder so numeric schemas pass", () => {
    const candidate = workflow([
      {
        id: "s1",
        type: "ai.extract",
        input: {
          fields: [{ name: "amount", type: "number", description: "amount" }],
          text: "{{trigger.body}}",
        },
      },
      {
        id: "s2",
        type: "ai.summarize",
        input: { text: "summary", maxWords: "{{s1.amount}}" },
      },
    ]);
    expect(validateWorkflow(candidate, integrations)).toEqual({ ok: true });
  });

  it("fails when a string field is used where a number is required", () => {
    const errors = errorsOf(
      workflow([
        {
          id: "s1",
          type: "ai.summarize",
          input: { text: "hello", maxWords: "{{trigger.subject}}" },
        },
      ]),
    );
    expect(errors).toContain("s1.input.maxWords");
    expect(errors).toContain("number");
  });

  it("stringifies whole templates inside string[] inputs", () => {
    const candidate = workflow([
      {
        id: "s1",
        type: "ai.extract",
        input: {
          fields: [{ name: "amount", type: "number", description: "amount" }],
          text: "{{trigger.body}}",
        },
      },
      {
        id: "s2",
        type: "sheets.append_row",
        input: { sheet: "Expenses", values: ["{{s1.amount}}"] },
      },
    ]);
    expect(validateWorkflow(candidate, integrations)).toEqual({ ok: true });
  });
});
