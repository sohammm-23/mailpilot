import { describe, expect, it } from "vitest";

import type { WorkflowRegistry } from "@/lib/workflow/registry";
import type { Workflow } from "@/lib/workflow/types";

import {
  buildWorkflowDisplay,
  refLabel,
  splitSegments,
  summarizeStepInput,
} from "./display";

const registry = {
  getTrigger: (type: string) => ({ type, title: "New email arrives" }),
  getAction: (type: string) => {
    if (type === "gmail.star") {
      return {
        type,
        title: "Star an email",
        description: "Adds the star to a message.",
        sideEffect: true,
        undoable: true,
      };
    }
    if (type === "ai.extract") {
      return {
        type,
        title: "Extract with AI",
        description: "Extract the named fields from text.",
        sideEffect: false,
        undoable: false,
      };
    }
    throw new Error(`Unknown action ${type}`);
  },
  listIntegrations: () => [{ id: "gmail", title: "Gmail" }],
} as unknown as WorkflowRegistry;

describe("refLabel", () => {
  it("labels trigger references", () => {
    expect(refLabel("trigger", "subject")).toBe("trigger · subject");
  });

  it("labels earlier-step references by number", () => {
    expect(refLabel("s1", "amount")).toBe("step 1 · amount");
    expect(refLabel("s12", "merchant_name")).toBe("step 12 · merchant name");
  });
});

describe("splitSegments", () => {
  it("keeps plain text as a single segment", () => {
    expect(splitSegments("hello")).toEqual([{ type: "text", value: "hello" }]);
  });

  it("splits text around template references", () => {
    const segments = splitSegments("Star {{trigger.subject}} now");

    expect(segments).toHaveLength(3);
    expect(segments[0]).toEqual({ type: "text", value: "Star" });
    expect(segments[1]).toMatchObject({
      type: "ref",
      source: "trigger",
      path: "subject",
      label: "trigger · subject",
    });
    expect(segments[2]).toEqual({ type: "text", value: "now" });
  });

  it("handles several references in one string", () => {
    const segments = splitSegments("₹{{s1.amount}} at {{s1.merchant}}");
    const chips = segments.filter((segment) => segment.type === "ref");

    expect(chips.map((chip) => chip.label)).toEqual([
      "step 1 · amount",
      "step 1 · merchant",
    ]);
  });
});

describe("summarizeStepInput", () => {
  it("renders reference chips for nested string fields", () => {
    const summary = summarizeStepInput({
      gmailId: "{{trigger.gmailId}}",
      text: "{{trigger.subject}} {{trigger.body}}",
      max: 5,
    });

    expect(summary.map((input) => input.key)).toEqual([
      "gmailId",
      "text",
      "max",
    ]);
    expect(summary[0].segments).toEqual([
      expect.objectContaining({ type: "ref", label: "trigger · gmailId" }),
    ]);
    expect(
      summary[1].segments
        .filter((segment) => segment.type === "ref")
        .map((segment) => segment.label),
    ).toEqual(["trigger · subject", "trigger · body"]);
    expect(summary[2].segments).toEqual([{ type: "text", value: "5" }]);
  });

  it("summarizes a field list by name", () => {
    const summary = summarizeStepInput({
      fields: [
        { name: "amount", type: "number", description: "amount debited" },
        { name: "merchant", type: "string", description: "who was paid" },
      ],
    });

    expect(summary[0].segments).toEqual([
      { type: "text", value: "amount, merchant" },
    ]);
  });

  it("describes filter conditions", () => {
    const summary = summarizeStepInput({
      all: [
        { left: "{{s1.amount}}", op: "gt", right: 0 },
      ],
    });

    expect(summary[0].segments[0]).toMatchObject({ type: "text" });
    expect(
      summary[0].segments
        .map((segment) => ("value" in segment ? segment.value : segment.label))
        .join(""),
    ).toContain("greater than");
  });
});

describe("buildWorkflowDisplay", () => {
  const workflow: Workflow = {
    version: 2,
    trigger: {
      type: "gmail.new_email",
      config: { from: "recruit", subjectContains: "interview" },
    },
    steps: [
      {
        id: "s1",
        type: "ai.extract",
        input: { text: "{{trigger.body}}", fields: [{ name: "salary" }] },
      },
      {
        id: "s2",
        type: "gmail.star",
        input: { gmailId: "{{trigger.gmailId}}" },
      },
    ],
  };

  it("builds a trigger summary and numbered step cards", () => {
    const display = buildWorkflowDisplay(workflow, registry);

    expect(display.trigger).toMatchObject({
      title: "New email arrives",
      integrationId: "gmail",
      integrationTitle: "Gmail",
    });
    expect(display.trigger.configSummary).toContain("from: recruit");
    expect(display.trigger.configSummary).toContain(
      "subject contains: interview",
    );

    expect(display.steps).toHaveLength(2);
    expect(display.steps[0]).toMatchObject({
      n: 1,
      title: "Extract with AI",
      sideEffect: false,
      undoable: false,
    });
    expect(display.steps[1]).toMatchObject({
      n: 2,
      title: "Star an email",
      sideEffect: true,
      undoable: true,
    });
  });

  it("falls back gracefully for an unknown action", () => {
    const display = buildWorkflowDisplay(
      {
        version: 2,
        trigger: { type: "gmail.new_email", config: {} },
        steps: [{ id: "s1", type: "future.action", input: {} }],
      },
      registry,
    );

    expect(display.steps[0].title).toBe("action");
    expect(display.steps[0].sideEffect).toBe(false);
    expect(display.trigger.configSummary).toBe("any event");
  });
});
