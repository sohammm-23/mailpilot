/**
 * pg-boss job for `sheets.new_row` (every 15 minutes).
 *
 * Registration (orchestrator, in `src/worker/index.ts`):
 *
 *   import { registerSheetsScanJob } from "./jobs/sheets-scan";
 *   ...
 *   await registerSheetsScanJob(boss);
 *
 * The job name (`sheets-scan`) is created/scheduled by the register function,
 * so it does not need to be added to `JOBS`.
 */
import { and, eq } from "drizzle-orm";
import type { Job, PgBoss } from "pg-boss";

import { db, schema } from "../../lib/db";
import {
  createGoogleServices,
  type GoogleServices,
} from "../../lib/integrations/google-services";
import {
  scanNewRows,
  type ScanNewRowsDeps,
  type SheetWatch,
} from "../../lib/integrations/sheets/scan";
import {
  readSheetLink,
  readSheetRowCount,
  writeSheetRowCount,
  type SheetLink,
} from "../../lib/integrations/sheets/store";
import { newRowConfigSchema } from "../../lib/integrations/sheets/triggers";
import { JOBS } from "../../lib/queue";
import { parseStoredWorkflow } from "../../lib/workflow/app";
import type { TriggerEvent } from "../../lib/workflow/types";

export {
  newRowEventId,
  scanNewRows,
  type ScanNewRowsDeps,
  type SheetWatch,
} from "../../lib/integrations/sheets/scan";

export const SHEETS_SCAN_JOB = "sheets-scan";
export const SHEETS_SCAN_CRON = "*/15 * * * *";

export type SheetsScanJobDeps = {
  loadWatches(): Promise<Map<string, SheetWatch[]>>;
  getServices(userId: string): Promise<GoogleServices>;
  getLink(userId: string, sheet: string): Promise<SheetLink | null>;
  getLastRowCount(userId: string, sheet: string): Promise<number | null>;
  setLastRowCount(userId: string, sheet: string, count: number): Promise<void>;
  enqueueEvent(event: TriggerEvent): Promise<void>;
  readRows?: ScanNewRowsDeps["readRows"];
  now?(): Date;
  logger?: { warn(message: string, context?: Record<string, unknown>): void };
};

/** Read enabled `sheets.new_row` automations and group them by user. */
export async function loadSheetWatches(): Promise<Map<string, SheetWatch[]>> {
  const rows = await db
    .select({
      id: schema.automations.id,
      userId: schema.automations.user_id,
      triggerType: schema.automations.trigger_type,
      compiledRule: schema.automations.compiled_rule,
    })
    .from(schema.automations)
    .where(
      and(
        eq(schema.automations.enabled, true),
        eq(schema.automations.trigger_type, "sheets.new_row"),
      ),
    );

  const byUser = new Map<string, SheetWatch[]>();
  for (const row of rows) {
    if (!row.triggerType) continue;
    try {
      const workflow = parseStoredWorkflow(row.compiledRule);
      if (workflow.trigger.type !== "sheets.new_row") continue;
      const config = newRowConfigSchema.safeParse(workflow.trigger.config);
      if (!config.success) continue;

      const watches = byUser.get(row.userId) ?? [];
      watches.push({ automationId: row.id, sheet: config.data.sheet });
      byUser.set(row.userId, watches);
    } catch {
      // A broken rule must not stop the scanner for everyone else.
    }
  }
  return byUser;
}

export function createSheetsScanDeps(
  boss: PgBoss,
  overrides: Partial<SheetsScanJobDeps> = {},
): SheetsScanJobDeps {
  const logger = overrides.logger ?? {
    warn(message: string, context?: Record<string, unknown>) {
      console.warn(`[sheets-scan] ${message}`, context ?? {});
    },
  };

  return {
    loadWatches: overrides.loadWatches ?? loadSheetWatches,
    getServices: overrides.getServices ?? createGoogleServices,
    getLink: overrides.getLink ?? readSheetLink,
    getLastRowCount: overrides.getLastRowCount ?? readSheetRowCount,
    setLastRowCount: overrides.setLastRowCount ?? writeSheetRowCount,
    enqueueEvent:
      overrides.enqueueEvent ??
      (async (event) => {
        await boss.send(JOBS.DISPATCH_EVENT, event, {
          singletonKey: `${event.userId}:${event.triggerType}:${event.eventId}`,
        });
      }),
    readRows: overrides.readRows,
    now: overrides.now,
    logger,
  };
}

export type SheetsScanResult = {
  users: number;
  newRows: number;
};

export async function runSheetsScan(
  deps: SheetsScanJobDeps,
): Promise<SheetsScanResult> {
  const byUser = await deps.loadWatches();
  let newRows = 0;

  for (const [userId, watches] of byUser) {
    try {
      const result = await scanNewRows(userId, {
        loadWatches: async () => watches,
        getServices: deps.getServices,
        getLink: deps.getLink,
        getLastRowCount: deps.getLastRowCount,
        setLastRowCount: deps.setLastRowCount,
        enqueueEvent: deps.enqueueEvent,
        readRows: deps.readRows,
        now: deps.now,
      });
      newRows += result.newRows;
    } catch (error) {
      const message = error instanceof Error ? error.message : "unknown error";
      deps.logger?.warn("sheet scan failed for user", { userId, message });
    }
  }

  return { users: byUser.size, newRows };
}

export async function runSheetsScanJob(
  _job: Job<unknown>,
  deps: SheetsScanJobDeps,
): Promise<void> {
  const result = await runSheetsScan(deps);
  if (result.newRows > 0) {
    console.log(
      `[sheets-scan] users=${result.users} newRows=${result.newRows}`,
    );
  }
}

export async function registerSheetsScanJob(boss: PgBoss): Promise<void> {
  const deps = createSheetsScanDeps(boss);
  await boss.createQueue(SHEETS_SCAN_JOB);
  await boss.work<unknown>(SHEETS_SCAN_JOB, async (jobs: Job<unknown>[]) => {
    for (const job of jobs) await runSheetsScanJob(job, deps);
  });
  await boss.schedule(SHEETS_SCAN_JOB, SHEETS_SCAN_CRON, null, {
    key: SHEETS_SCAN_JOB,
    singletonKey: SHEETS_SCAN_JOB,
  });
  console.log(
    `[worker] registered ${SHEETS_SCAN_JOB}; scheduled every 15 minutes`,
  );
}
