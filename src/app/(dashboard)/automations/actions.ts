"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";

import { getDb } from "@/lib/db";
import { automations } from "@/lib/db/schema";
import {
  compileForUser,
  dryRunForUser,
  type DryRunResult,
} from "@/lib/pipeline/services";
import {
  automationFieldsFromWorkflow,
  getRegistry,
} from "@/lib/workflow/app";
import { requireUser } from "@/lib/session";

import {
  RUN_ONCE_TRIGGER_TYPE,
  runOnceEvent,
} from "@/lib/integrations/core";
import { buildRunWorkflowSingletonKey, getBoss, JOBS } from "@/lib/queue";

import { errorMessage, fail, ok, zodErrorMessage } from "../_lib/result";
import { buildWorkflowDisplay, type CompileActionData } from "./display";
import {
  compileAutomationSchema,
  deleteAutomationSchema,
  dryRunAutomationSchema,
  saveAutomationSchema,
  setAutomationEnabledSchema,
  updateAutomationModeSchema,
} from "./schema";

/**
 * Every action authenticates first and scopes writes by `user_id`; the client
 * only ever supplies an id, never ownership.
 */

export async function compileAutomationAction(
  input: unknown,
): Promise<{ ok: true; data: CompileActionData } | { ok: false; error: string }> {
  const user = await requireUser();
  const parsed = compileAutomationSchema.safeParse(input);
  if (!parsed.success) return fail(zodErrorMessage(parsed.error));

  try {
    const result = await compileForUser(user.id, parsed.data.text);
    if (!result.ok) return ok(result);

    return ok({
      ...result,
      display: buildWorkflowDisplay(result.workflow, getRegistry()),
    });
  } catch (error) {
    // compileForUser may throw on an unexpected provider/registry failure;
    // surface the message inline instead of crashing the client.
    return fail(errorMessage(error));
  }
}

export async function dryRunAutomationAction(
  input: unknown,
): Promise<{ ok: true; data: DryRunResult } | { ok: false; error: string }> {
  const user = await requireUser();
  const parsed = dryRunAutomationSchema.safeParse(input);
  if (!parsed.success) return fail(zodErrorMessage(parsed.error));

  try {
    const result = await dryRunForUser(user.id, parsed.data.workflow, {
      limit: 25,
    });
    return ok(result);
  } catch (error) {
    return fail(errorMessage(error));
  }
}

export async function saveAutomationAction(
  input: unknown,
): Promise<{ ok: true; data: { id: string } } | { ok: false; error: string }> {
  const user = await requireUser();
  const parsed = saveAutomationSchema.safeParse(input);
  if (!parsed.success) return fail(zodErrorMessage(parsed.error));

  const { name, sourceText, workflow, mode } = parsed.data;

  try {
    const fields = automationFieldsFromWorkflow(workflow);
    const [row] = await getDb()
      .insert(automations)
      .values({
        user_id: user.id,
        name,
        source_text: sourceText,
        compiled_rule: fields.compiled_rule,
        trigger_type: fields.trigger_type,
        mode,
        enabled: true,
        version: 1,
      })
      .returning({ id: automations.id });

    if (!row) return fail("Could not save the automation. Please try again.");

    // One-off automations ("add my dentist appointment Friday 4pm") run once,
    // right now. eventId is derived from the automation id, so it can never
    // fire twice.
    if (fields.trigger_type === RUN_ONCE_TRIGGER_TYPE) {
      const event = runOnceEvent(user.id, row.id);
      const boss = await getBoss();
      await boss.send(
        JOBS.RUN_WORKFLOW,
        { automationId: row.id, event },
        {
          singletonKey: buildRunWorkflowSingletonKey(row.id, event.eventId),
        },
      );
    }

    revalidatePath("/automations");
    return ok({ id: row.id });
  } catch (error) {
    return fail(errorMessage(error));
  }
}

/**
 * Changing only the trust mode must not invalidate an in-flight approval, so it
 * deliberately leaves `version` alone. There is no edit-in-place for the
 * compiled workflow yet; a future rule edit must bump `version`.
 */
export async function setAutomationEnabledAction(
  input: unknown,
): Promise<{ ok: true; data: { id: string } } | { ok: false; error: string }> {
  const user = await requireUser();
  const parsed = setAutomationEnabledSchema.safeParse(input);
  if (!parsed.success) return fail(zodErrorMessage(parsed.error));

  try {
    const [row] = await getDb()
      .update(automations)
      .set({ enabled: parsed.data.enabled })
      .where(
        and(
          eq(automations.id, parsed.data.id),
          eq(automations.user_id, user.id),
        ),
      )
      .returning({ id: automations.id });

    if (!row) return fail("Automation not found.");

    revalidatePath("/automations");
    return ok({ id: row.id });
  } catch (error) {
    return fail(errorMessage(error));
  }
}

export async function updateAutomationModeAction(
  input: unknown,
): Promise<{ ok: true; data: { id: string } } | { ok: false; error: string }> {
  const user = await requireUser();
  const parsed = updateAutomationModeSchema.safeParse(input);
  if (!parsed.success) return fail(zodErrorMessage(parsed.error));

  try {
    const [row] = await getDb()
      .update(automations)
      .set({ mode: parsed.data.mode })
      .where(
        and(
          eq(automations.id, parsed.data.id),
          eq(automations.user_id, user.id),
        ),
      )
      .returning({ id: automations.id });

    if (!row) return fail("Automation not found.");

    revalidatePath("/automations");
    return ok({ id: row.id });
  } catch (error) {
    return fail(errorMessage(error));
  }
}

export async function deleteAutomationAction(
  input: unknown,
): Promise<{ ok: true; data: { id: string } } | { ok: false; error: string }> {
  const user = await requireUser();
  const parsed = deleteAutomationSchema.safeParse(input);
  if (!parsed.success) return fail(zodErrorMessage(parsed.error));

  try {
    const [row] = await getDb()
      .delete(automations)
      .where(
        and(
          eq(automations.id, parsed.data.id),
          eq(automations.user_id, user.id),
        ),
      )
      .returning({ id: automations.id });

    if (!row) return fail("Automation not found.");

    revalidatePath("/automations");
    return ok({ id: row.id });
  } catch (error) {
    return fail(errorMessage(error));
  }
}
