import { describe, expect, it } from "vitest";

import {
  automationIdSchema,
  compileAutomationSchema,
  deleteAutomationSchema,
  dryRunAutomationSchema,
  MAX_AUTOMATION_TEXT_LENGTH,
  saveAutomationSchema,
  sourceTextSchema,
  updateAutomationModeSchema,
  workflowDocumentSchema,
} from "./schema";

const workflow = {
  version: 2 as const,
  trigger: { type: "gmail.new_email", config: { from: "recruit" } },
  steps: [
    { id: "s1", type: "gmail.star", input: { gmailId: "{{trigger.gmailId}}" } },
  ],
};

const uuid = "11111111-1111-4111-8111-111111111111";

describe("sourceTextSchema", () => {
  it("trims and accepts a normal description", () => {
    const result = sourceTextSchema.safeParse(
      "  Star emails from recruiters about interviews  ",
    );

    expect(result.success).toBe(true);
    expect(result.data).toBe("Star emails from recruiters about interviews");
  });

  it("rejects blank descriptions", () => {
    expect(sourceTextSchema.safeParse("   ").success).toBe(false);
  });

  it("rejects descriptions longer than 600 characters", () => {
    expect(sourceTextSchema.safeParse("x".repeat(601)).success).toBe(false);
  });

  it("accepts exactly 600 characters", () => {
    expect(sourceTextSchema.safeParse("x".repeat(600)).success).toBe(true);
    expect(MAX_AUTOMATION_TEXT_LENGTH).toBe(600);
  });
});

describe("compileAutomationSchema", () => {
  it("requires a text field", () => {
    expect(compileAutomationSchema.safeParse({}).success).toBe(false);
    expect(
      compileAutomationSchema.safeParse({ text: "Star invoices" }).success,
    ).toBe(true);
  });
});

describe("workflowDocumentSchema", () => {
  it("accepts a v2 workflow", () => {
    expect(workflowDocumentSchema.safeParse(workflow).success).toBe(true);
  });

  it("rejects a v1 rule", () => {
    expect(
      workflowDocumentSchema.safeParse({
        trigger: { type: "new_email" },
        conditions: { all: [] },
        actions: [{ type: "star" }],
      }).success,
    ).toBe(false);
  });

  it("rejects a workflow with an invalid step id", () => {
    expect(
      workflowDocumentSchema.safeParse({
        ...workflow,
        steps: [{ id: "one", type: "gmail.star", input: {} }],
      }).success,
    ).toBe(false);
  });

  it("rejects a workflow with no steps", () => {
    expect(
      workflowDocumentSchema.safeParse({ ...workflow, steps: [] }).success,
    ).toBe(false);
  });
});

describe("dryRunAutomationSchema", () => {
  it("accepts a v2 workflow", () => {
    expect(dryRunAutomationSchema.safeParse({ workflow }).success).toBe(true);
  });

  it("rejects a legacy rule field", () => {
    expect(
      dryRunAutomationSchema.safeParse({
        rule: {
          trigger: { type: "new_email" },
          conditions: { all: [] },
          actions: [{ type: "star" }],
        },
      }).success,
    ).toBe(false);
  });
});

describe("saveAutomationSchema", () => {
  it("accepts a complete automation", () => {
    const result = saveAutomationSchema.safeParse({
      name: "Interview invites",
      sourceText: "Star emails from recruiters about interviews",
      workflow,
      mode: "approve",
    });

    expect(result.success).toBe(true);
  });

  it("rejects an empty name", () => {
    const result = saveAutomationSchema.safeParse({
      name: "  ",
      sourceText: "Star emails",
      workflow,
      mode: "suggest",
    });

    expect(result.success).toBe(false);
  });

  it("rejects an unknown trust mode", () => {
    const result = saveAutomationSchema.safeParse({
      name: "Interview invites",
      sourceText: "Star emails",
      workflow,
      mode: "yolo",
    });

    expect(result.success).toBe(false);
  });

  it("rejects a missing workflow", () => {
    const result = saveAutomationSchema.safeParse({
      name: "Interview invites",
      sourceText: "Star emails",
      mode: "auto",
    });

    expect(result.success).toBe(false);
  });
});

describe("automationIdSchema", () => {
  it("only accepts UUIDs", () => {
    expect(automationIdSchema.safeParse(uuid).success).toBe(true);
    expect(automationIdSchema.safeParse("42").success).toBe(false);
    expect(
      automationIdSchema.safeParse("'; drop table automations; --").success,
    ).toBe(false);
  });
});

describe("set/update/delete input schemas", () => {
  it("validates mode updates", () => {
    expect(
      updateAutomationModeSchema.safeParse({ id: uuid, mode: "auto" }).success,
    ).toBe(true);
    expect(
      updateAutomationModeSchema.safeParse({ id: uuid, mode: "loud" }).success,
    ).toBe(false);
  });

  it("validates deletes by id", () => {
    expect(deleteAutomationSchema.safeParse({ id: uuid }).success).toBe(true);
    expect(deleteAutomationSchema.safeParse({ id: "not-a-uuid" }).success).toBe(
      false,
    );
  });
});
