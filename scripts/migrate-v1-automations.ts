/**
 * Migrate stored v1 automations to v2 workflows.
 *
 *   npx tsx scripts/migrate-v1-automations.ts --dry-run   # report only
 *   npx tsx scripts/migrate-v1-automations.ts             # write in one tx
 *
 * Only rows whose `compiled_rule` still parses as a v1 rule are touched. Each
 * candidate is migrated, validated against the real registered integrations,
 * and (outside `--dry-run`) updated in a single transaction. Output is limited
 * to ids and ok/warnings — never email addresses or rule text.
 */
import { config } from "dotenv";

config({ path: [".env.local", ".env"], quiet: true });

import { eq } from "drizzle-orm";

import { closeDb, getDb, schema } from "@/lib/db";
import { compiledRuleSchema } from "@/lib/engine/rule-schema";
import { integrations } from "@/lib/integrations";
import { validateWorkflow } from "@/lib/workflow/compiler/validate";
import { migrateV1Rule } from "@/lib/workflow/migrate-v1";
import type { Workflow } from "@/lib/workflow/types";

type Row = {
  id: string;
  version: number;
  compiled_rule: unknown;
};

type Converted = {
  id: string;
  version: number;
  workflow: Workflow;
  warnings: string[];
  valid: boolean;
  errors: string[];
};

function isV1Rule(value: unknown): boolean {
  return compiledRuleSchema.safeParse(value).success;
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const db = getDb();

  const rows = (await db
    .select({
      id: schema.automations.id,
      version: schema.automations.version,
      compiled_rule: schema.automations.compiled_rule,
    })
    .from(schema.automations)) as Row[];

  const candidates = rows.filter((row) => isV1Rule(row.compiled_rule));

  console.log(
    `v1 automations: ${candidates.length} of ${rows.length}${dryRun ? " (dry run)" : ""}`,
  );

  const converted: Converted[] = [];
  for (const row of candidates) {
    const warnings: string[] = [];
    let workflow: Workflow;
    try {
      workflow = migrateV1Rule(row.compiled_rule, warnings);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      converted.push({
        id: row.id,
        version: row.version,
        workflow: { version: 2, trigger: { type: "", config: {} }, steps: [] },
        warnings,
        valid: false,
        errors: [`migration failed: ${message}`],
      });
      continue;
    }

    const validation = validateWorkflow(workflow, integrations);
    converted.push({
      id: row.id,
      version: row.version,
      workflow,
      warnings,
      valid: validation.ok,
      errors: validation.ok ? [] : validation.errors,
    });
  }

  for (const item of converted) {
    if (!item.valid) {
      console.log(`  ${item.id}  INVALID: ${item.errors.join("; ")}`);
      continue;
    }
    const warningText =
      item.warnings.length > 0 ? ` (warnings: ${item.warnings.join("; ")})` : "";
    console.log(`  ${item.id}  ok${warningText}`);
  }

  const valid = converted.filter((item) => item.valid);
  const invalid = converted.length - valid.length;
  const warningCount = converted.reduce(
    (total, item) => total + item.warnings.length,
    0,
  );

  if (!dryRun && valid.length > 0) {
    await db.transaction(async (tx) => {
      for (const item of valid) {
        await tx
          .update(schema.automations)
          .set({
            compiled_rule: item.workflow as unknown as Record<string, unknown>,
            trigger_type: item.workflow.trigger.type,
            version: item.version + 1,
          })
          .where(eq(schema.automations.id, item.id));
      }
    });
    console.log(`converted ${valid.length} automation(s) in one transaction`);
  } else if (dryRun) {
    console.log(`would convert ${valid.length} automation(s)`);
  }

  if (invalid > 0) {
    console.log(`${invalid} automation(s) are invalid and were not changed`);
    process.exitCode = 1;
  }
  if (warningCount > 0) {
    console.log(`${warningCount} warning(s)`);
  }
}

main()
  .catch((error: unknown) => {
    console.error(
      "FAILED:",
      error instanceof Error ? `${error.name}: ${error.message}` : error,
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    // Release the pool or the process would stay alive after the report.
    await closeDb();
  });
