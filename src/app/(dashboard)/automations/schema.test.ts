import { describe, expect, it } from "vitest";

import {
  automationIdSchema,
  compileAutomationSchema,
  deleteAutomationSchema,
  dryRunAutomationSchema,
  saveAutomationSchema,
  sourceTextSchema,
  updateAutomationModeSchema,
} from "./schema";

const rule = {
  trigger: { type: "new_email" as const },
  conditions: {
    all: [{ type: "from_contains" as const, value: "recruit" }],
  },
  actions: [{ type: "star" as const }],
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

  it("rejects descriptions longer than 500 characters", () => {
    expect(sourceTextSchema.safeParse("x".repeat(501)).success).toBe(false);
  });

  it("accepts exactly 500 characters", () => {
    expect(sourceTextSchema.safeParse("x".repeat(500)).success).toBe(true);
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

describe("dryRunAutomationSchema", () => {
  it("accepts a compiled rule", () => {
    expect(dryRunAutomationSchema.safeParse({ rule }).success).toBe(true);
  });

  it("rejects a rule with an unsupported action", () => {
    const result = dryRunAutomationSchema.safeParse({
      rule: { ...rule, actions: [{ type: "forward" }] },
    });

    expect(result.success).toBe(false);
  });

  it("rejects a rule with no actions", () => {
    const result = dryRunAutomationSchema.safeParse({
      rule: { ...rule, actions: [] },
    });

    expect(result.success).toBe(false);
  });
});

describe("saveAutomationSchema", () => {
  it("accepts a complete automation", () => {
    const result = saveAutomationSchema.safeParse({
      name: "Interview invites",
      sourceText: "Star emails from recruiters about interviews",
      rule,
      mode: "approve",
    });

    expect(result.success).toBe(true);
  });

  it("rejects an empty name", () => {
    const result = saveAutomationSchema.safeParse({
      name: "  ",
      sourceText: "Star emails",
      rule,
      mode: "suggest",
    });

    expect(result.success).toBe(false);
  });

  it("rejects an unknown trust mode", () => {
    const result = saveAutomationSchema.safeParse({
      name: "Interview invites",
      sourceText: "Star emails",
      rule,
      mode: "yolo",
    });

    expect(result.success).toBe(false);
  });
});

describe("automationIdSchema", () => {
  it("only accepts UUIDs", () => {
    expect(automationIdSchema.safeParse(uuid).success).toBe(true);
    expect(automationIdSchema.safeParse("42").success).toBe(false);
    expect(automationIdSchema.safeParse("'; drop table automations; --").success).toBe(
      false,
    );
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
