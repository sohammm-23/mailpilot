/**
 * Built-in `core` integration: `filter` and `format`.
 *
 * These steps never leave MailPilot and need no connection. `filter` is
 * special-cased by the runner: its `all`/`any` conditions contain templates in
 * `left`, so the runner resolves them with `evaluateConditions` and passes the
 * result to `execute` as `{ passed }`.
 */
import { z, type ZodType } from "zod";

import { evaluateConditions } from "@/lib/workflow/conditions";
import type { TemplateScope } from "@/lib/workflow/template";
import type {
  ActionDef,
  Condition,
  ConditionOp,
  FieldSpec,
  Integration,
  Json,
  JsonObject,
  TriggerDef,
} from "@/lib/workflow/types";

// ---------------------------------------------------------------------------
// Conditions (shared shape with workflow `when`)
// ---------------------------------------------------------------------------

const CONDITION_OP_VALUES: [ConditionOp, ...ConditionOp[]] = [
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
];

export const conditionSchema = z.object({
  left: z.string(),
  op: z.enum(CONDITION_OP_VALUES),
  right: z
    .union([
      z.string(),
      z.number(),
      z.boolean(),
      z.array(z.union([z.string(), z.number()])),
    ])
    .optional(),
});

/** Shape of a `filter` step's input (conditions are NOT pre-resolved). */
export const filterInputSchema = z.object({
  all: z.array(conditionSchema).optional(),
  any: z.array(conditionSchema).optional(),
});

export type FilterInput = z.infer<typeof filterInputSchema>;

export type FilterEvaluation = {
  pass: boolean;
  reasons: string[];
};

/**
 * Evaluate the `all` and `any` blocks of a filter against the current scope.
 * Both must pass when present; a missing block is not a constraint.
 */
export function evaluateFilter(
  input: FilterInput,
  scope: TemplateScope,
): FilterEvaluation {
  const reasons: string[] = [];
  let pass = true;

  if (input.all && input.all.length > 0) {
    const all = evaluateConditions(input.all, scope, "all");
    pass = pass && all.pass;
    reasons.push(...all.reasons);
  }

  if (input.any && input.any.length > 0) {
    const any = evaluateConditions(input.any, scope, "any");
    pass = pass && any.pass;
    reasons.push(...any.reasons);
  }

  return { pass, reasons };
}

// ---------------------------------------------------------------------------
// JSON + format helpers
// ---------------------------------------------------------------------------

const jsonValueSchema: z.ZodType<Json> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ]),
);

const formatTransformSchema = z.enum(["uppercase", "lowercase", "trim"]);

/** Accept a whole-template that resolved to a number/boolean as text. */
const templateValueSchema = z
  .union([z.string(), z.number(), z.boolean()])
  .transform((value) => String(value));

export const formatInputSchema = z
  .object({
    template: templateValueSchema.optional(),
    values: z.record(z.string(), jsonValueSchema).optional(),
    transform: formatTransformSchema.optional(),
  })
  .refine(
    (input) => input.template !== undefined || input.values !== undefined,
    { message: "format needs either template or values" },
  );

export type FormatInput = z.infer<typeof formatInputSchema>;

export type FormatTransform = z.infer<typeof formatTransformSchema>;

function applyTransform(text: string, transform?: FormatTransform): string {
  switch (transform) {
    case "uppercase":
      return text.toUpperCase();
    case "lowercase":
      return text.toLowerCase();
    case "trim":
      return text.trim();
    default:
      return text;
  }
}

const FORMAT_OUTPUT_FIELDS: FieldSpec[] = [
  {
    name: "text",
    type: "string",
    description: "Interpolated (and optionally transformed) text.",
  },
];

const FILTER_INPUT_FIELDS: FieldSpec[] = [
  {
    name: "all",
    type: "object[]",
    description: "Every condition must pass for the workflow to continue.",
    required: false,
  },
  {
    name: "any",
    type: "object[]",
    description: "At least one condition must pass for the workflow to continue.",
    required: false,
  },
];

const FORMAT_INPUT_FIELDS: FieldSpec[] = [
  {
    name: "template",
    type: "string",
    description: "Text with {{template}} references, e.g. \"₹{{s1.amount}} at {{s1.merchant}}\".",
    required: false,
  },
  {
    name: "values",
    type: "object",
    description: "A JSON object to pass through as this step's output.",
    required: false,
  },
  {
    name: "transform",
    type: "string",
    description: "Optional text transform: uppercase, lowercase or trim.",
    required: false,
    enum: ["uppercase", "lowercase", "trim"],
  },
];

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

export const filterAction: ActionDef = {
  type: "filter",
  title: "Filter",
  description:
    "Stop the workflow unless the conditions match. Use for 'only if the amount is greater than 0'.",
  inputSchema: filterInputSchema as unknown as ZodType<JsonObject>,
  inputFields: FILTER_INPUT_FIELDS,
  outputFields: [
    {
      name: "passed",
      type: "boolean",
      description: "Whether the conditions passed.",
    },
  ],
  sideEffect: false,
  undoable: false,
  examples: ["only continue if the amount is greater than 0"],
  // The runner evaluates the conditions and calls execute({ passed }). Calling
  // execute directly with raw conditions is not supported.
  execute: async (input) => {
    const passed = input.passed === true;
    return {
      output: { passed },
      summary: passed ? "Matched, continuing" : "No match, nothing else ran",
    };
  },
};

export const formatAction: ActionDef = {
  type: "format",
  title: "Format",
  description:
    "Build a string from templates (e.g. a notification body) or pass a JSON object through unchanged.",
  inputSchema: formatInputSchema as unknown as ZodType<JsonObject>,
  inputFields: FORMAT_INPUT_FIELDS,
  outputFields: FORMAT_OUTPUT_FIELDS,
  sideEffect: false,
  undoable: false,
  examples: ['format "₹{{s1.amount}} spent at {{s1.merchant}}"'],
  dynamicOutputFields: (input) => {
    const parsed = formatInputSchema.safeParse(input);
    if (!parsed.success || parsed.data.values === undefined) {
      return FORMAT_OUTPUT_FIELDS;
    }
    const fields: FieldSpec[] = Object.keys(parsed.data.values).map((name) => ({
      name,
      type: "string",
      description: `Value of "${name}" passed through format.`,
    }));
    return parsed.data.template !== undefined
      ? [
          ...fields,
          {
            name: "text",
            type: "string",
            description: "Interpolated (and optionally transformed) text.",
          },
        ]
      : fields;
  },
  execute: async (input) => {
    const parsed = formatInputSchema.parse(input);

    if (parsed.values !== undefined) {
      const output: JsonObject = { ...parsed.values };
      if (parsed.template !== undefined) {
        output.text = applyTransform(parsed.template, parsed.transform);
      }
      return {
        output,
        summary: `formatted ${Object.keys(parsed.values).length} value(s)`,
      };
    }

    const text = applyTransform(parsed.template ?? "", parsed.transform);
    return { output: { text }, summary: "formatted text" };
  },
};

// ---------------------------------------------------------------------------
// core.run_once — one-off requests ("add a dentist appointment Friday 4pm")
// ---------------------------------------------------------------------------

export const RUN_ONCE_TRIGGER_TYPE = "core.run_once";

const runOnceConfigSchema = z.object({}).strict();

export const runOnceTrigger: TriggerDef<
  z.infer<typeof runOnceConfigSchema>,
  { ranAt: string }
> = {
  type: RUN_ONCE_TRIGGER_TYPE,
  title: "Run once, right after saving",
  description:
    "For one-off requests with no recurring trigger (e.g. 'add my dentist appointment on Friday 4pm', 'create a yearly birthday event'). Runs a single time when the automation is saved.",
  configSchema: runOnceConfigSchema,
  configFields: [],
  outputFields: [
    { name: "ranAt", type: "datetime", description: "When it ran", required: true },
  ],
  examples: [
    "Add my mom's birthday on 12 March every year",
    "Put a dentist appointment on my calendar Friday at 4pm",
  ],
  async hydrate(event) {
    return { ranAt: event.occurredAt };
  },
};

/** The single event a run-once automation receives (eventId = automation id → fires once). */
export function runOnceEvent(userId: string, automationId: string, now = new Date()) {
  return {
    userId,
    triggerType: RUN_ONCE_TRIGGER_TYPE,
    eventId: `run_once:${automationId}`,
    ref: {},
    occurredAt: now.toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Integration
// ---------------------------------------------------------------------------

export const coreIntegration: Integration = {
  id: "core",
  title: "Built-in steps",
  description:
    "Filtering and formatting steps that run inside MailPilot without a connection, plus a run-once trigger for one-off requests.",
  connection: "none",
  triggers: [runOnceTrigger as unknown as TriggerDef],
  actions: [filterAction, formatAction],
};

export type { Condition };
