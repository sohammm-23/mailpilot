import { z } from "zod";

import { MAX_INPUT_LENGTH } from "@/lib/engine/compiler";
import { compiledRuleSchema } from "@/lib/engine/rule-schema";

/**
 * Input validation for the automations server actions. Kept in a plain module
 * (not the `"use server"` file) so the schemas are unit-testable and the action
 * file exports only async functions.
 */

export const automationModeSchema = z.enum(["suggest", "approve", "auto"]);

export const sourceTextSchema = z
  .string()
  .trim()
  .min(1, "Describe what this automation should do.")
  .max(
    MAX_INPUT_LENGTH,
    `That description is too long (max ${MAX_INPUT_LENGTH} characters).`,
  );

export const automationNameSchema = z
  .string()
  .trim()
  .min(1, "Give the automation a name.")
  .max(80, "Keep the name to 80 characters or fewer.");

export const automationIdSchema = z.uuid("That automation id is not valid.");

export const compileAutomationSchema = z.object({
  text: sourceTextSchema,
});

export const dryRunAutomationSchema = z.object({
  rule: compiledRuleSchema,
});

export const saveAutomationSchema = z.object({
  name: automationNameSchema,
  sourceText: sourceTextSchema,
  rule: compiledRuleSchema,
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
