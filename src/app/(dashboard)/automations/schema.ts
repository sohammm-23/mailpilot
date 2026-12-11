import { z } from "zod";

import { workflowSchema } from "@/lib/workflow/compiler/schema";

/**
 * Input validation for the automations server actions. Kept in a plain module
 * (not the `"use server"` file) so the schemas are unit-testable and the action
 * file exports only async functions.
 *
 * v2: automations store a workflow document (see `src/lib/workflow/types.ts`).
 * The schema here mirrors that shape so obviously malformed client input is
 * rejected before it reaches `compileForUser`/the database; the authoritative
 * semantic validation (known triggers/actions, template references, policy)
 * still happens inside the compiler.
 */

export const automationModeSchema = z.enum(["suggest", "approve", "auto"]);

/** Keep in sync with `MAX_INPUT_LENGTH` in the workflow compiler. */
export const MAX_AUTOMATION_TEXT_LENGTH = 600;

export const sourceTextSchema = z
  .string()
  .trim()
  .min(1, "Describe what this automation should do.")
  .max(
    MAX_AUTOMATION_TEXT_LENGTH,
    `That description is too long (max ${MAX_AUTOMATION_TEXT_LENGTH} characters).`,
  );

export const automationNameSchema = z
  .string()
  .trim()
  .min(1, "Give the automation a name.")
  .max(80, "Keep the name to 80 characters or fewer.");

export const automationIdSchema = z.uuid("That automation id is not valid.");

/** Mirrors `Workflow` from `src/lib/workflow/types.ts`. */
export const workflowDocumentSchema = workflowSchema;

export const compileAutomationSchema = z.object({
  text: sourceTextSchema,
});

export const dryRunAutomationSchema = z.object({
  workflow: workflowDocumentSchema,
});

export const saveAutomationSchema = z.object({
  name: automationNameSchema,
  sourceText: sourceTextSchema,
  workflow: workflowDocumentSchema,
  mode: automationModeSchema,
});

export const setAutomationEnabledSchema = z.object({
  id: automationIdSchema,
  enabled: z.boolean(),
});

export const updateAutomationModeSchema = z.object({
  id: automationIdSchema,
  mode: automationModeSchema,
});

export const deleteAutomationSchema = z.object({
  id: automationIdSchema,
});

export type AutomationModeInput = z.infer<typeof automationModeSchema>;
export type SaveAutomationInput = z.infer<typeof saveAutomationSchema>;
