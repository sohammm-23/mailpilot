import { describe, expect, it } from "vitest";

import type { CompiledRule } from "@/lib/engine/rule-schema";
import { integrations } from "@/lib/integrations";
import { validateWorkflow } from "@/lib/workflow/compiler/validate";
import { migrateV1Rule } from "@/lib/workflow/migrate-v1";
import type { Workflow } from "@/lib/workflow/types";

function rule(overrides: Partial<CompiledRule> = {}): CompiledRule {
  return {
    trigger: { type: "new_email" },
    conditions: { all: [] },
    actions: [{ type: "star" }],
    ...overrides,
  } as CompiledRule;
}

function expectValid(workflow: Workflow): void {
  const result = validateWorkflow(workflow, integrations);
  if (!result.ok) {
    throw new Error(`expected a valid workflow:\n${result.errors.join("\n")}`);
  }
}

describe("migrateV1Rule", () => {
  it("moves deterministic conditions into the trigger config", () => {
    const workflow = migrateV1Rule(
      rule({
        conditions: {
          all: [
            { type: "from_contains", value: "billing@acme.com" },
            { type: "subject_contains", value: "invoice" },
            { type: "has_attachment" },
            { type: "has_label", label: "Finance" },
          ],
        },
      }),
    );

    expect(workflow.trigger).toEqual({
      type: "gmail.new_email",
      config: {
        from: "billing@acme.com",
        subjectContains: "invoice",
        hasAttachment: true,
        label: "Finance",
      },
    });
    expectValid(workflow);
  });

  it("maps from_domain to a sender config filter", () => {
    const workflow = migrateV1Rule(
      rule({
        conditions: { all: [{ type: "from_domain", value: "acme.com" }] },
      }),
    );

    expect(workflow.trigger.config).toEqual({ from: "acme.com" });
    expectValid(workflow);
  });

  it("keeps body_contains and to_contains as filter conditions", () => {
    const workflow = migrateV1Rule(
      rule({
        conditions: {
          all: [
            { type: "body_contains", value: "debited" },
            { type: "to_contains", value: "support@" },
          ],
        },
      }),
    );

    expect(workflow.steps[0]).toMatchObject({
      id: "s1",
      type: "filter",
      input: {
        all: [
          { left: "{{trigger.body}}", op: "contains", right: "debited" },
          { left: "{{trigger.to}}", op: "contains", right: "support@" },
        ],
      },
    });
    expectValid(workflow);
  });

  it("turns each semantic condition into ai.classify + is_true filter", () => {
    const workflow = migrateV1Rule(
      rule({
        conditions: {
          all: [
            { type: "semantic", question: "Is this an interview invitation?" },
          ],
        },
      }),
    );

    expect(workflow.steps[0]).toMatchObject({
      id: "s1",
      type: "ai.classify",
      input: {
        text: "{{trigger.subject}}\n{{trigger.body}}",
        question: "Is this an interview invitation?",
      },
    });
    expect(workflow.steps[1]).toMatchObject({
      id: "s2",
      type: "filter",
      input: { all: [{ left: "{{s1.answer}}", op: "is_true" }] },
    });
    expectValid(workflow);
  });

  it("keeps any-conditions inside an OR filter instead of the trigger config", () => {
    const workflow = migrateV1Rule(
      rule({
        conditions: {
          all: [],
          any: [
            { type: "subject_contains", value: "urgent" },
            { type: "semantic", question: "Does this need a reply today?" },
          ],
        },
      }),
    );

    expect(workflow.trigger.config).toEqual({});
    const filter = workflow.steps.find((step) => step.type === "filter");
    expect(filter?.input.any).toEqual([
      { left: "{{trigger.subject}}", op: "contains", right: "urgent" },
      { left: "{{s1.answer}}", op: "is_true" },
    ]);
    expectValid(workflow);
  });

  it("maps each simple action", () => {
    const cases: Array<[CompiledRule["actions"][number], string]> = [
      [{ type: "unstar" }, "gmail.unstar"],
      [{ type: "archive" }, "gmail.archive"],
      [{ type: "mark_read" }, "gmail.mark_read"],
      [{ type: "add_label", label: "Clients" }, "gmail.add_label"],
    ];

    for (const [action, expectedType] of cases) {
      const workflow = migrateV1Rule(rule({ actions: [action] }));
      expect(workflow.steps[0]).toMatchObject({
        type: expectedType,
        input: { gmailId: "{{trigger.gmailId}}" },
      });
      expectValid(workflow);
    }
  });

  it("expands create_calendar_event into ai.extract + calendar.create_event", () => {
    const workflow = migrateV1Rule(
      rule({ actions: [{ type: "create_calendar_event" }] }),
    );

    expect(workflow.steps[0]).toMatchObject({
      id: "s1",
      type: "ai.extract",
      input: { text: "{{trigger.subject}}\n{{trigger.body}}" },
    });
    expect(workflow.steps[1]).toMatchObject({
      id: "s2",
      type: "calendar.create_event",
      input: {
        title: "{{s1.title}}",
        start: "{{s1.start}}",
        end: "{{s1.end}}",
        location: "{{s1.location}}",
      },
    });
    expectValid(workflow);
  });

  it("drops telegram_notify and followup_reminder with warnings", () => {
    const warnings: string[] = [];
    const workflow = migrateV1Rule(
      rule({
        actions: [
          { type: "telegram_notify", template: "summary" },
          { type: "followup_reminder", days: 3 },
          { type: "star" },
        ],
      }),
      warnings,
    );

    expect(workflow.steps.map((step) => step.type)).toEqual(["gmail.star"]);
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toMatch(/Telegram/);
    expect(warnings[1]).toMatch(/follow-up/);
    expectValid(workflow);
  });

  it("produces a workflow that validates for every condition and action type", () => {
    const workflows = [
      migrateV1Rule(
        rule({
          conditions: {
            all: [
              { type: "from_contains", value: "acme.com" },
              { type: "subject_contains", value: "invoice" },
              { type: "has_attachment" },
              { type: "has_label", label: "Finance" },
              { type: "body_contains", value: "due" },
            ],
          },
          actions: [
            { type: "star" },
            { type: "add_label", label: "Bills" },
            { type: "create_calendar_event" },
          ],
        }),
      ),
      migrateV1Rule(
        rule({
          conditions: {
            all: [{ type: "semantic", question: "Is this a receipt?" }],
          },
          actions: [
            { type: "archive" },
            { type: "mark_read" },
          ],
        }),
      ),
    ];

    for (const workflow of workflows) expectValid(workflow);
  });

  it("throws for data that is not a v1 rule", () => {
    expect(() => migrateV1Rule({ nope: true })).toThrow();
  });
});
