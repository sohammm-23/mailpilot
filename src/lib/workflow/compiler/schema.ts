/**
 * Zod schema for the compiler LLM's JSON output.
 *
 * The model returns exactly one of:
 *   { status: "ok", name, workflow, notDone? }  a workflow that is then validated
 *   { status: "unsupported", reason }      the ENTIRE request is impossible
 *   { status: "needs_info", question }     an essential detail is missing
 */
import { z } from "zod";

import type { ConditionOp, Json } from "@/lib/workflow/types";

export const CONDITION_OPS = [
  "eq",
  "neq",
  "gt",
  "gte",
  "lt",
  "lte",
  "contains",
  "not_contains",
  "starts_with",
  "ends_with",
  "matches_domain",
  "exists",
  "not_exists",
  "is_true",
  "is_false",
  "in",
] as const satisfies readonly ConditionOp[];

/** Recursive JSON value, so `input` is a real JsonObject (not `unknown`). */
export const jsonValueSchema: z.ZodType<Json> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ]),
);

export const jsonObjectSchema = z.record(z.string(), jsonValueSchema);

export const conditionSchema = z.strictObject({
  left: z.string().min(1),
  op: z.enum(CONDITION_OPS),
  right: z
    .union([
      z.string(),
      z.number(),
      z.boolean(),
      z.array(z.union([z.string(), z.number()])),
    ])
    .optional(),
});

export const stepSchema = z.strictObject({
  id: z.string().regex(/^s\d+$/, "step id must look like s1, s2, …"),
  type: z.string().trim().min(1).max(80),
  input: jsonObjectSchema,
  when: z.array(conditionSchema).min(1).optional(),
});

export const workflowSchema = z.strictObject({
  version: z.literal(2),
  trigger: z.strictObject({
    type: z.string().trim().min(1).max(80),
    config: jsonObjectSchema,
  }),
  steps: z.array(stepSchema).min(1).max(10),
});

export const compilerOkSchema = z.strictObject({
  status: z.literal("ok"),
  name: z.string().trim().min(3).max(60),
  workflow: workflowSchema,
  /**
   * Parts of a multi-part request that were deliberately skipped because they
   * are impossible. The compiler still returns the buildable workflow and each
   * entry is surfaced to the user as a "Skipped: …" warning.
   */
  notDone: z
    .array(z.string().trim().min(1).max(300))
    .min(1)
    .max(10)
    .optional(),
});

export const compilerUnsupportedSchema = z.strictObject({
  status: z.literal("unsupported"),
  reason: z.string().trim().min(1).max(500),
});

export const compilerNeedsInfoSchema = z.strictObject({
  status: z.literal("needs_info"),
  question: z.string().trim().min(1).max(300),
});

export const compilerOutputSchema = z.discriminatedUnion("status", [
  compilerOkSchema,
  compilerUnsupportedSchema,
  compilerNeedsInfoSchema,
]);

export type CompilerOutput = z.infer<typeof compilerOutputSchema>;
export type CompilerOkOutput = z.infer<typeof compilerOkSchema>;

/**
 * Stage-1 routing output. The model only picks integration ids; core and ai
 * are always included by the compiler, and unknown ids are ignored.
 */
export const routerOutputSchema = z.strictObject({
  integrations: z
    .array(z.string().trim().min(1).max(80))
    .max(20)
    .default([]),
  status: z.literal("unsupported").optional(),
  reason: z.string().trim().min(1).max(500).optional(),
});

export type RouterOutput = z.infer<typeof routerOutputSchema>;
