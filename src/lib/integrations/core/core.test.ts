import { describe, expect, it } from "vitest";

import {
  coreIntegration,
  evaluateFilter,
  filterAction,
  filterInputSchema,
  formatAction,
  formatInputSchema,
} from "@/lib/integrations/core";
import type { TemplateScope } from "@/lib/workflow/template";
import { createTestContext } from "@/lib/workflow/test-support";

const scope: TemplateScope = {
  trigger: { text: "hello", amount: 1299.5 },
  steps: { s1: { amount: 1299.5, merchant: "Swiggy", category: "Food" } },
};

describe("core integration", () => {
  it("needs no connection and exposes filter + format", () => {
    expect(coreIntegration.id).toBe("core");
    expect(coreIntegration.connection).toBe("none");
    expect(coreIntegration.actions.map((action) => action.type)).toEqual([
      "filter",
      "format",
    ]);
    expect(filterAction.sideEffect).toBe(false);
    expect(formatAction.sideEffect).toBe(false);
  });
});

describe("evaluateFilter", () => {
  it("passes when all conditions pass", () => {
    const result = evaluateFilter(
      {
        all: [{ left: "{{s1.amount}}", op: "gt", right: 0 }],
      },
      scope,
    );
    expect(result.pass).toBe(true);
    expect(result.reasons[0]).toContain("pass");
  });

  it("fails when an 'all' condition fails and an 'any' block has no match", () => {
    expect(
      evaluateFilter(
        { all: [{ left: "{{s1.amount}}", op: "gt", right: 10000 }] },
        scope,
      ).pass,
    ).toBe(false);

    expect(
      evaluateFilter(
        {
          any: [
            { left: "{{s1.category}}", op: "eq", right: "Travel" },
            { left: "{{s1.merchant}}", op: "eq", right: "Zomato" },
          ],
        },
        scope,
      ).pass,
    ).toBe(false);
  });

  it("requires both all and any blocks when both are present", () => {
    expect(
      evaluateFilter(
        {
          all: [{ left: "{{s1.amount}}", op: "gt", right: 0 }],
          any: [{ left: "{{s1.category}}", op: "eq", right: "Food" }],
        },
        scope,
      ).pass,
    ).toBe(true);

    expect(
      evaluateFilter(
        {
          all: [{ left: "{{s1.amount}}", op: "gt", right: 0 }],
          any: [{ left: "{{s1.category}}", op: "eq", right: "Travel" }],
        },
        scope,
      ).pass,
    ).toBe(false);
  });

  it("passes an empty filter", () => {
    expect(evaluateFilter({}, scope)).toEqual({ pass: true, reasons: [] });
  });

  it("accepts the condition schema", () => {
    expect(
      filterInputSchema.safeParse({
        all: [{ left: "{{s1.amount}}", op: "gt", right: 0 }],
      }).success,
    ).toBe(true);
    expect(
      filterInputSchema.safeParse({
        all: [{ left: "{{s1.amount}}", op: "nope", right: 0 }],
      }).success,
    ).toBe(false);
  });
});

describe("filter action execute", () => {
  it("returns { passed } from the resolved value", async () => {
    const ctx = createTestContext();
    await expect(filterAction.execute({ passed: false }, ctx)).resolves.toEqual({
      output: { passed: false },
      summary: "No match, nothing else ran",
    });
    await expect(filterAction.execute({ passed: true }, ctx)).resolves.toEqual({
      output: { passed: true },
      summary: "Matched, continuing",
    });
  });
});

describe("format action", () => {
  it("returns interpolated text with an optional transform", async () => {
    const ctx = createTestContext();

    await expect(
      formatAction.execute({ template: "Paid at Swiggy" }, ctx),
    ).resolves.toEqual({
      output: { text: "Paid at Swiggy" },
      summary: "formatted text",
    });

    await expect(
      formatAction.execute(
        { template: "  paid at swiggy  ", transform: "uppercase" },
        ctx,
      ),
    ).resolves.toMatchObject({ output: { text: "  PAID AT SWIGGY  " } });

    await expect(
      formatAction.execute(
        { template: "  paid  ", transform: "trim" },
        ctx,
      ),
    ).resolves.toMatchObject({ output: { text: "paid" } });
  });

  it("passes a values object through unchanged", async () => {
    const ctx = createTestContext();
    const result = await formatAction.execute(
      { values: { merchant: "Swiggy", amount: 349 } },
      ctx,
    );

    expect(result.output).toEqual({ merchant: "Swiggy", amount: 349 });
  });

  it("adds formatted text to a values object when both are given", async () => {
    const ctx = createTestContext();
    const result = await formatAction.execute(
      { values: { merchant: "Swiggy" }, template: "hi", transform: "uppercase" },
      ctx,
    );

    expect(result.output).toEqual({ merchant: "Swiggy", text: "HI" });
  });

  it("rejects input without template or values", () => {
    expect(formatInputSchema.safeParse({}).success).toBe(false);
    expect(formatInputSchema.safeParse({ values: { a: 1 } }).success).toBe(true);
  });

  it("describes dynamic output fields for values", () => {
    expect(
      formatAction.dynamicOutputFields?.({ values: { merchant: "Swiggy" } }),
    ).toEqual([
      {
        name: "merchant",
        type: "string",
        description: 'Value of "merchant" passed through format.',
      },
    ]);

    expect(formatAction.dynamicOutputFields?.({ template: "x" })).toEqual(
      formatAction.outputFields,
    );
  });
});

describe("core.run_once", () => {
  it("is registered, has no config, and hydrates ranAt from the event", async () => {
    const { coreIntegration, runOnceEvent, RUN_ONCE_TRIGGER_TYPE } = await import(
      "./index"
    );
    const trigger = coreIntegration.triggers.find(
      (t) => t.type === RUN_ONCE_TRIGGER_TYPE,
    );
    expect(trigger).toBeDefined();
    expect(trigger!.configSchema.safeParse({}).success).toBe(true);
    expect(trigger!.configSchema.safeParse({ extra: 1 }).success).toBe(false);

    const event = runOnceEvent("user-1", "auto-1", new Date("2026-12-12T10:00:00Z"));
    expect(event.eventId).toBe("run_once:auto-1");
    const output = await trigger!.hydrate(event, {} as never);
    expect(output).toEqual({ ranAt: "2026-12-12T10:00:00.000Z" });
  });
});
