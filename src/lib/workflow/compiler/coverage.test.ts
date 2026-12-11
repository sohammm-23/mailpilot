import { describe, expect, it } from "vitest";

import type { Workflow } from "@/lib/workflow/types";
import { runCoverage } from "@/lib/workflow/compiler/coverage";
import { COVERAGE_CASES } from "@/lib/workflow/compiler/coverage-cases";
import {
  ScriptedProvider,
  fixtureIntegrations,
} from "@/lib/workflow/compiler/test-fixtures";

const integrations = fixtureIntegrations();
const route = (ids: string[]) => ({ integrations: ids });

const okWorkflow: Workflow = {
  version: 2,
  trigger: { type: "gmail.new_email", config: {} },
  steps: [
    {
      id: "s1",
      type: "filter",
      input: { all: [{ left: "{{trigger.fromAddress}}", op: "matches_domain", right: "acme.com" }] },
    },
    { id: "s2", type: "push.notify", input: { title: "Mail", body: "{{trigger.subject}}" } },
  ],
};

describe("runCoverage", () => {
  it("passes matching cases", async () => {
    const llm = new ScriptedProvider([
      route(["gmail"]),
      { status: "ok", name: "Acme mail", workflow: okWorkflow },
      route([]),
      { status: "unsupported", reason: "not supported" },
    ]);
    const outcomes = await runCoverage(
      [
        {
          id: "ok-case",
          request: "Push me emails from acme.com",
          expect: {
            status: "ok",
            triggerType: "gmail.new_email",
            mustIncludeSteps: ["push.notify"],
          },
        },
        {
          id: "unsupported-case",
          request: "Delete everything",
          expect: { status: "unsupported" },
        },
      ],
      llm,
      integrations,
    );

    expect(outcomes.map((outcome) => outcome.pass)).toEqual([true, true]);
    expect(outcomes[0].reasons).toEqual([]);
  });

  it("reports status, trigger and step mismatches", async () => {
    const llm = new ScriptedProvider([
      route(["gmail"]),
      { status: "unsupported", reason: "not supported" },
      route([]),
      { status: "ok", name: "Acme mail", workflow: okWorkflow },
    ]);
    const outcomes = await runCoverage(
      [
        {
          id: "wanted-ok",
          request: "Push me emails from acme.com",
          expect: { status: "ok", triggerType: "gmail.new_email" },
        },
        {
          id: "wanted-unsupported",
          request: "Delete everything",
          expect: { status: "unsupported" },
        },
      ],
      llm,
      integrations,
    );

    expect(outcomes[0].pass).toBe(false);
    expect(outcomes[0].reasons[0]).toContain("expected ok, got unsupported");
    expect(outcomes[1].pass).toBe(false);
    expect(outcomes[1].reasons[0]).toContain("expected unsupported");

    const mismatch = await runCoverage(
      [
        {
          id: "trigger-mismatch",
          request: "x",
          expect: {
            status: "ok",
            triggerType: "ios.message_received",
            mustIncludeSteps: ["ai.extract"],
            mustNotIncludeSteps: ["gmail.star"],
          },
        },
      ],
      new ScriptedProvider([
        route(["gmail"]),
        { status: "ok", name: "Acme mail", workflow: okWorkflow },
      ]),
      integrations,
    );
    expect(mismatch[0].reasons).toEqual([
      "expected trigger ios.message_received, got gmail.new_email",
      "missing step ai.extract",
    ]);
  });

  it("checks required warning substrings", async () => {
    const partialOk = (notDone?: string[]) => ({
      status: "ok",
      name: "Acme mail",
      workflow: okWorkflow,
      ...(notDone ? { notDone } : {}),
    });
    const llm = new ScriptedProvider([
      route(["gmail"]),
      partialOk(["Forwarding email is not supported."]),
      route(["gmail"]),
      partialOk(),
    ]);
    const outcomes = await runCoverage(
      [
        {
          id: "warn-present",
          request: "Star Amazon mail and forward it to my wife",
          expect: { status: "ok", mustWarn: ["Skipped"] },
        },
        {
          id: "warn-missing",
          request: "Star Amazon mail and forward it to my wife",
          expect: { status: "ok", mustWarn: ["Skipped"] },
        },
      ],
      llm,
      integrations,
    );

    expect(outcomes[0].pass).toBe(true);
    expect(outcomes[1].pass).toBe(false);
    expect(outcomes[1].reasons[0]).toContain("missing warning");
  });

  it("ships a starter suite with realistic coverage", () => {
    expect(COVERAGE_CASES.length).toBeGreaterThanOrEqual(30);
    expect(new Set(COVERAGE_CASES.map((testCase) => testCase.id)).size).toBe(
      COVERAGE_CASES.length,
    );
    const requests = COVERAGE_CASES.map((testCase) => testCase.request).join("\n");
    expect(requests).toContain("debited");
    expect(requests).toContain("PNR");
    expect(COVERAGE_CASES.some((testCase) => testCase.expect.status === "needs_info")).toBe(true);
    expect(COVERAGE_CASES.some((testCase) => testCase.expect.status === "unsupported")).toBe(true);
    expect(
      COVERAGE_CASES.some(
        (testCase) => testCase.expect.triggerType === "core.run_once",
      ),
    ).toBe(true);
    expect(
      COVERAGE_CASES.some((testCase) => (testCase.expect.mustWarn ?? []).length > 0),
    ).toBe(true);
  });
});
