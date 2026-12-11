import { z } from "zod";

/**
 * Compiled automation rule schema (see docs/PLAN.md "Rule format").
 *
 * The schema is deliberately strict: unknown conditions or actions are rejected,
 * which makes unsupported actions (forwarding, sending, deleting, ...) impossible
 * to represent, even if an LLM tries to emit them.
 */

const valueSchema = z.string().trim().min(1);
const labelSchema = z.string().trim().min(1).max(100);

const fromContainsSchema = z.strictObject({
  type: z.literal("from_contains"),
  value: valueSchema,
});

const fromDomainSchema = z.strictObject({
  type: z.literal("from_domain"),
  value: valueSchema,
});

const subjectContainsSchema = z.strictObject({
  type: z.literal("subject_contains"),
  value: valueSchema,
});

const bodyContainsSchema = z.strictObject({
  type: z.literal("body_contains"),
  value: valueSchema,
});

const toContainsSchema = z.strictObject({
  type: z.literal("to_contains"),
  value: valueSchema,
});

const hasAttachmentSchema = z.strictObject({
  type: z.literal("has_attachment"),
});

const hasLabelSchema = z.strictObject({
  type: z.literal("has_label"),
  label: labelSchema,
});

const semanticSchema = z.strictObject({
  type: z.literal("semantic"),
  question: z.string().trim().min(5).max(200),
});

export const deterministicConditionSchema = z.discriminatedUnion("type", [
  fromContainsSchema,
  fromDomainSchema,
  subjectContainsSchema,
  bodyContainsSchema,
  toContainsSchema,
  hasAttachmentSchema,
  hasLabelSchema,
]);

export const semanticConditionSchema = semanticSchema;

export const conditionSchema = z.discriminatedUnion("type", [
  fromContainsSchema,
  fromDomainSchema,
  subjectContainsSchema,
  bodyContainsSchema,
  toContainsSchema,
  hasAttachmentSchema,
  hasLabelSchema,
  semanticSchema,
]);

/**
 * `all` must match in full. When `any` is present and non-empty at least one
 * of its conditions must also match. Empty arrays are allowed and mean "all
 * mail"; the compiler emits a warning for a rule with no conditions at all.
 */
export const conditionsSchema = z.strictObject({
  all: z.array(conditionSchema),
  any: z.array(conditionSchema).optional(),
});

const starSchema = z.strictObject({ type: z.literal("star") });
const unstarSchema = z.strictObject({ type: z.literal("unstar") });
const addLabelSchema = z.strictObject({
  type: z.literal("add_label"),
  label: labelSchema,
});
const archiveSchema = z.strictObject({ type: z.literal("archive") });
const markReadSchema = z.strictObject({ type: z.literal("mark_read") });
const createCalendarEventSchema = z.strictObject({
  type: z.literal("create_calendar_event"),
});
const telegramNotifySchema = z.strictObject({
  type: z.literal("telegram_notify"),
  template: z.enum(["summary", "full"]),
});
const followupReminderSchema = z.strictObject({
  type: z.literal("followup_reminder"),
  days: z.number().int().min(1).max(30),
});

export const actionSchema = z.discriminatedUnion("type", [
  starSchema,
  unstarSchema,
  addLabelSchema,
  archiveSchema,
  markReadSchema,
  createCalendarEventSchema,
  telegramNotifySchema,
  followupReminderSchema,
]);

export const actionsSchema = z
  .array(actionSchema)
  .min(1)
  .max(5)
  .superRefine((actions, ctx) => {
    const seen = new Set<string>();
    actions.forEach((action, index) => {
      // Adding several labels is the one intentional exception.
      if (action.type === "add_label") return;
      if (seen.has(action.type)) {
        ctx.addIssue({
          code: "custom",
          message: `Duplicate action "${action.type}"`,
          path: [index],
        });
      }
      seen.add(action.type);
    });
  });

export const triggerSchema = z.strictObject({
  type: z.literal("new_email"),
});

export const compiledRuleSchema = z.strictObject({
  trigger: triggerSchema,
  conditions: conditionsSchema,
  actions: actionsSchema,
});

export type Condition = z.infer<typeof conditionSchema>;
export type DeterministicCondition = z.infer<typeof deterministicConditionSchema>;
export type SemanticCondition = z.infer<typeof semanticConditionSchema>;
export type Action = z.infer<typeof actionSchema>;
export type Conditions = z.infer<typeof conditionsSchema>;
export type CompiledRule = z.infer<typeof compiledRuleSchema>;

/** Parse untrusted data into a `CompiledRule`, throwing a ZodError if invalid. */
export function parseRule(input: unknown): CompiledRule {
  return compiledRuleSchema.parse(input);
}
