import { and, desc, eq } from "drizzle-orm";

import type { Database } from "@/lib/db";
import { automations } from "@/lib/db/schema";

/**
 * Read-only automation queries used by the dashboard pages.
 *
 * Every helper takes the database client explicitly so tests can pass a mock,
 * and every helper filters by `userId` — never trust an id from the client.
 */

export type AutomationMode = typeof automations.$inferSelect.mode;

export type AutomationRecord = {
  id: string;
  name: string;
  sourceText: string;
  compiledRule: Record<string, unknown>;
  triggerType: string | null;
  version: number;
  mode: AutomationMode;
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
};

function mapAutomation(
  row: typeof automations.$inferSelect,
): AutomationRecord {
  return {
    id: row.id,
    name: row.name,
    sourceText: row.source_text,
    compiledRule: row.compiled_rule,
    triggerType: row.trigger_type,
    version: row.version,
    mode: row.mode,
    enabled: row.enabled,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** All automations for one user, newest first. */
export async function listAutomations(
  db: Database,
  userId: string,
): Promise<AutomationRecord[]> {
  const rows = await db
    .select()
    .from(automations)
    .where(eq(automations.user_id, userId))
    .orderBy(desc(automations.created_at));

  return rows.map(mapAutomation);
}

/** A single automation, scoped to its owner. */
export async function getAutomation(
  db: Database,
  userId: string,
  automationId: string,
): Promise<AutomationRecord | null> {
  const rows = await db
    .select()
    .from(automations)
    // Both conditions are required: the id alone is not proof of ownership.
    .where(
      and(
        eq(automations.user_id, userId),
        eq(automations.id, automationId),
      ),
    )
    .limit(1);

  const row = rows[0];
  return row ? mapAutomation(row) : null;
}
