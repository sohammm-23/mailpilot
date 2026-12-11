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
  /** Other outcomes that are equally acceptable for ambiguous requests. */
  alsoAccept?: Array<"ok" | "unsupported" | "needs_info">;
  /** Exact type, or a prefix ending in "*" (e.g. "schedule.*"). */
  triggerType?: string;
  mustIncludeSteps?: string[];
  mustNotIncludeSteps?: string[];
  /** Substrings that must appear in at least one warning (e.g. "Skipped"). */
  mustWarn?: string[];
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

  const accepted = [expected.status, ...(expected.alsoAccept ?? [])];
  const actualStatus = result.ok ? "ok" : result.kind;
  if (accepted.includes(actualStatus as CoverageExpectation["status"]) && actualStatus !== expected.status) {
    // An accepted alternative outcome: no further structural checks apply.
    if (!result.ok) return reasons;
  }

  if (!result.ok) {
    if (!accepted.includes(result.kind as CoverageExpectation["status"])) {
      reasons.push(
        `expected ${expected.status}, got ${result.kind} (${result.message})`,
      );
    }
    return reasons;
  }

  if (!accepted.includes("ok")) {
    reasons.push(
      `expected ${expected.status}, but the request compiled to a workflow`,
    );
    return reasons;
  }

  const triggerMatches = (actual: string, want: string) =>
    want.endsWith("*") ? actual.startsWith(want.slice(0, -1)) : actual === want;
  if (
    expected.triggerType &&
    !triggerMatches(result.workflow.trigger.type, expected.triggerType)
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

  const warnings = result.warnings.join(" ");
  for (const expectedWarning of expected.mustWarn ?? []) {
    if (!warnings.includes(expectedWarning)) {
      reasons.push(`missing warning containing "${expectedWarning}"`);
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
