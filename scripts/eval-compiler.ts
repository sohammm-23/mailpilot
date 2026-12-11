/**
 * Evaluate the compiler's coverage suite against the REAL free LLM pool.
 * Never prints env values. Uses whatever integrations are registered.
 *
 *   npx tsx scripts/eval-compiler.ts
 *
 * Runs cases sequentially with a 4s pause (free-tier rate limits). Not part of
 * `npm test` — tests mock the LLM and never hit the network.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";

import { config } from "dotenv";

import type { LLMProvider } from "@/lib/llm/types";
import type { Integration } from "@/lib/workflow/types";
import { runCoverage } from "@/lib/workflow/compiler/coverage";
import { COVERAGE_CASES as ALL_CASES } from "@/lib/workflow/compiler/coverage-cases";

/** EVAL_ONLY=id1,id2 runs a subset. */
const ONLY = (process.env.EVAL_ONLY ?? "").split(",").map((id) => id.trim()).filter(Boolean);
const COVERAGE_CASES = ONLY.length > 0 ? ALL_CASES.filter((c) => ONLY.includes(c.id)) : ALL_CASES;

config({ path: ".env.local", quiet: true });

const PAUSE_MS = Number(process.env.EVAL_PAUSE_MS ?? 4000);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function loadIntegrations(): Promise<Integration[] | null> {
  const indexPath = join(process.cwd(), "src", "lib", "integrations", "index.ts");
  if (!existsSync(indexPath)) {
    console.log(
      "No src/lib/integrations/index.ts yet — register integrations first, then re-run.",
    );
    return null;
  }

  // Non-literal specifier: the module may legitimately not exist yet.
  const specifier = "@/lib/integrations";
  const moduleRecord = (await import(specifier)) as Record<string, unknown>;
  const raw =
    moduleRecord.integrations ??
    moduleRecord.allIntegrations ??
    moduleRecord.default ??
    [];
  if (!Array.isArray(raw) || raw.length === 0) {
    console.log(
      "src/lib/integrations/index.ts does not export a non-empty `integrations` array.",
    );
    return null;
  }
  return raw as Integration[];
}

async function main() {
  const integrations = await loadIntegrations();
  if (!integrations) return;

  const { getDefaultProvider } = await import("@/lib/llm");
  let llm: LLMProvider;
  try {
    llm = getDefaultProvider();
  } catch {
    console.log(
      "No default LLM provider configured (GEMINI_API_KEY or GROQ_API_KEY).",
    );
    return;
  }

  console.log(
    `Compiler coverage: ${COVERAGE_CASES.length} cases · model ${llm.id} · ${integrations.length} integrations`,
  );
  console.log("");

  let passed = 0;
  const failures: { id: string; reasons: string[] }[] = [];

  for (const [index, testCase] of COVERAGE_CASES.entries()) {
    const started = Date.now();
    const outcomes = await runCoverage(
      [testCase],
      llm,
      integrations,
      { now: new Date(), timeZone: "Asia/Kolkata" },
    );
    const outcome = outcomes[0];
    const elapsed = Date.now() - started;
    const status = outcome.pass ? "PASS" : "FAIL";
    if (outcome.pass) {
      passed += 1;
    } else {
      failures.push({ id: testCase.id, reasons: outcome.reasons });
    }
    const detail = outcome.result.ok
      ? `${outcome.result.workflow.trigger.type} → ${outcome.result.workflow.steps
          .map((step) => step.type)
          .join(" → ")}`
      : `${outcome.result.kind}: ${outcome.result.message}`;
    console.log(
      `${status}  ${String(elapsed).padStart(6)}ms  ${testCase.id.padEnd(28)} ${detail}`,
    );

    if (index < COVERAGE_CASES.length - 1) {
      await sleep(PAUSE_MS);
    }
  }

  console.log("");
  console.log(`${passed}/${COVERAGE_CASES.length} passed`);
  if (failures.length > 0) {
    console.log("");
    for (const failure of failures) {
      console.log(`FAIL ${failure.id}`);
      for (const reason of failure.reasons) console.log(`  - ${reason}`);
    }
    process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  console.error(
    "FAILED:",
    error instanceof Error ? `${error.name}: ${error.message}` : error,
  );
  process.exit(1);
});
