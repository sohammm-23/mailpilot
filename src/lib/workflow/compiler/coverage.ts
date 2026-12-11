/**
 * Coverage-suite harness for the compiler.
 *
 * Each case is a realistic English request plus what a correct compilation
 * must look like. `runCoverage` compiles them one at a time (free-tier LLMs
 * rate-limit aggressively) and returns a pass/fail outcome per case.
 */
import type { LLMProvider } from "@/lib/llm/types";
import type { Integration } from "@/lib/workflow/types";

import {
  compileWorkflow,
  type CompileOptions,
  type CompileV2Result,
} from "@/lib/workflow/compiler/compile";

export type CoverageExpectation = {
  status: "ok" | "unsupported" | "needs_info";
  triggerType?: string;
  mustIncludeSteps?: string[];
  mustNotIncludeSteps?: string[];
};

export type CoverageCase = {
  id: string;
  request: string;
  expect: CoverageExpectation;
};

export type CoverageOutcome = {
  id: string;
  request: string;
  pass: boolean;
  reasons: string[];
  result: CompileV2Result;
};

function checkOutcome(
  testCase: CoverageCase,
  result: CompileV2Result,
): string[] {
  const expected = testCase.expect;
  const reasons: string[] = [];

  if (!result.ok) {
    if (result.kind !== expected.status) {
      reasons.push(
        `expected ${expected.status}, got ${result.kind} (${result.message})`,
      );
    }
    return reasons;
  }

  if (expected.status !== "ok") {
    reasons.push(
      `expected ${expected.status}, but the request compiled to a workflow`,
    );
    return reasons;
  }

  if (
    expected.triggerType &&
    result.workflow.trigger.type !== expected.triggerType
  ) {
    reasons.push(
      `expected trigger ${expected.triggerType}, got ${result.workflow.trigger.type}`,
    );
  }

  const stepTypes = result.workflow.steps.map((step) => step.type);
  for (const required of expected.mustIncludeSteps ?? []) {
    if (!stepTypes.includes(required)) {
      reasons.push(`missing step ${required}`);
    }
  }
  for (const forbidden of expected.mustNotIncludeSteps ?? []) {
    if (stepTypes.includes(forbidden)) {
      reasons.push(`must not include step ${forbidden}`);
    }
  }

  return reasons;
}

/** Run the suite sequentially against one provider. */
export async function runCoverage(
  cases: CoverageCase[],
  llm: LLMProvider,
  integrations: Integration[],
  options: CompileOptions = {},
): Promise<CoverageOutcome[]> {
  const outcomes: CoverageOutcome[] = [];

  for (const testCase of cases) {
    let result: CompileV2Result;
    try {
      result = await compileWorkflow(
        testCase.request,
        llm,
        integrations,
        options,
      );
    } catch (error) {
      result = {
        ok: false,
        kind: "error",
        message: error instanceof Error ? error.message : "unknown error",
      };
    }
    const reasons = checkOutcome(testCase, result);
    outcomes.push({
      id: testCase.id,
      request: testCase.request,
      pass: reasons.length === 0,
      reasons,
      result,
    });
  }

  return outcomes;
}
