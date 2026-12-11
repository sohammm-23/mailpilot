import { describe, expect, it } from "vitest";

import type { WorkflowRunEntry } from "@/lib/queries/runs";
import type { WorkflowRegistry } from "@/lib/workflow/registry";

import {
  actionTitle,
  RUN_TEXT_LIMIT,
  toRunStepViews,
  toWorkflowRunView,
  truncateForDisplay,
  triggerTitle,
} from "./run-display";

const registry = {
  getAction: (type: string) => {
    if (type === "gmail.star") return { title: "Star an email" };
    throw new Error(`Unknown action ${type}`);
  },
  getTrigger: (type: string) => {
    if (type === "gmail.new_email") return { title: "New email arrives" };
    throw new Error(`Unknown trigger ${type}`);
  },
} as unknown as WorkflowRegistry;

describe("truncateForDisplay", () => {
  it("leaves short text alone", () => {
    expect(truncateForDisplay("hello")).toBe("hello");
  });

  it("truncates long text to the limit", () => {
    const result = truncateForDisplay("x".repeat(500));
    expect(result).toHaveLength(RUN_TEXT_LIMIT);
    expect(result.endsWith("…")).toBe(true);
  });
});

describe("actionTitle / triggerTitle", () => {
  it("uses registry titles and humanizes unknown types", () => {
    expect(actionTitle("gmail.star", registry)).toBe("Star an email");
    expect(actionTitle("gmail.mark_read", registry)).toBe("mark read");
    expect(triggerTitle("gmail.new_email", registry)).toBe(
      "New email arrives",
    );
    expect(triggerTitle("ios.message_received", registry)).toBe(
      "message received",
    );
  });
});

describe("toRunStepViews", () => {
  it("maps steps and truncates summaries/errors", () => {
    const views = toRunStepViews(
      [
        {
          stepId: "s1",
          type: "gmail.star",
          status: "done",
          summary: "starred the email",
          output: { body: "secret" },
        },
        {
          stepId: "s2",
          type: "gmail.mark_read",
          status: "failed",
          summary: "x".repeat(400),
          output: null,
          error: "y".repeat(400),
        },
      ],
      registry,
    );

    expect(views).toHaveLength(2);
    expect(views[0]).toMatchObject({
      stepId: "s1",
      title: "Star an email",
      status: "done",
      error: null,
    });
    expect(views[1].summary).toHaveLength(RUN_TEXT_LIMIT);
    expect(views[1].error).toHaveLength(RUN_TEXT_LIMIT);
    expect(views[1]).not.toHaveProperty("output");
  });
});

describe("toWorkflowRunView", () => {
  it("adds trigger and step presentation", () => {
    const run: WorkflowRunEntry = {
      id: "run-1",
      automationName: "Expense logger",
      triggerType: "gmail.new_email",
      status: "completed",
      mode: "auto",
      error: null,
      createdAt: new Date("2026-01-01T10:00:00Z"),
      steps: [
        {
          stepId: "s1",
          type: "gmail.star",
          status: "done",
          summary: "starred the email",
          output: null,
        },
      ],
    };

    const view = toWorkflowRunView(run, registry);

    expect(view.triggerTitle).toBe("New email arrives");
    expect(view.steps[0].title).toBe("Star an email");
  });
});
