/**
 * Static validation for a compiled v2 workflow against the integration catalog.
 *
 * Everything here is deterministic and offline: the compiler runs it before an
 * automation is saved, and the (short) errors are fed back to the LLM to repair
 * its output. Checks:
 *   - trigger + step types exist; trigger config matches its schema
 *   - step ids are unique and sequential s1..sN
 *   - every template references the trigger or an EARLIER step and a real field
 *   - nested template paths only traverse object / object[] fields
 *   - literalOnly inputs never contain templates
 *   - each step input matches the action's inputSchema, with templates replaced
 *     by placeholders so non-string schemas still validate
 */
import { exfiltrationViolations } from "@/lib/workflow/exfil-guard";
import { literalValueAllowed } from "@/lib/workflow/literal-guard";
import type { ZodError } from "zod";

import type {
  ActionDef,
  FieldSpec,
  Integration,
  Json,
  JsonObject,
  TriggerDef,
  Workflow,
  WorkflowStep,
} from "@/lib/workflow/types";
import {
  findMalformedTemplates,
  isWholeTemplate,
  parseRefs,
  type TemplateRef,
} from "@/lib/workflow/template-syntax";

export type ValidationResult = { ok: true } | { ok: false; errors: string[] };

type ResolvedStep = { step: WorkflowStep; fields: FieldSpec[] };

type TemplateContext = {
  trigger: TriggerDef | undefined;
  triggerFields: FieldSpec[];
  /** Steps before the one being validated, with their resolved output fields. */
  resolved: ResolvedStep[];
  /** Every step id in the workflow (to distinguish later from unknown steps). */
  allStepIds: string[];
};

function fieldNames(fields: FieldSpec[]): string {
  if (fields.length === 0) return "none";
  const names = fields.slice(0, 8).map((field) => field.name);
  return fields.length > names.length
    ? `${names.join(", ")}, …`
    : names.join(", ");
}

function typeNames(map: Map<string, unknown>): string {
  const names = [...map.keys()].slice(0, 12);
  const more = map.size > names.length ? ", …" : "";
  return `${names.join(", ")}${more}`;
}

function formatIssues(prefix: string, error: ZodError): string[] {
  return error.issues.slice(0, 5).map((issue) => {
    const path =
      issue.path.length > 0 ? `${prefix}.${issue.path.join(".")}` : prefix;
    const message = issue.message.replace(/^invalid input:\s*/i, "");
    return `${path}: ${message}`;
  });
}

function matchField(
  head: string,
  rest: string[],
  fields: FieldSpec[],
  owner: string,
): { field?: FieldSpec; error?: string } {
  const field = fields.find((candidate) => candidate.name === head);
  if (!field) {
    return {
      error: `${owner} has no output field "${head}" (available: ${fieldNames(fields)}).`,
    };
  }
  if (rest.length > 0 && field.type !== "object" && field.type !== "object[]") {
    return {
      error: `"${head}" is a ${field.type}; nested paths are only allowed for object and object[] fields.`,
    };
  }
  return { field };
}

function resolveRef(
  ref: TemplateRef,
  context: TemplateContext,
): { field?: FieldSpec; error?: string } {
  const [head, ...rest] = ref.path;
  if (!head) return { error: "the template has an empty field path." };

  if (ref.source === "trigger") {
    if (!context.trigger) {
      return { error: "the workflow does not have a valid trigger." };
    }
    return matchField(head, rest, context.triggerFields, "the trigger");
  }

  const index = context.resolved.findIndex(
    (entry) => entry.step.id === ref.source,
  );
  if (index === -1) {
    return {
      error: context.allStepIds.includes(ref.source)
        ? `${ref.source} is a later step — only earlier steps can be referenced.`
        : `unknown step "${ref.source}".`,
    };
  }
  return matchField(
    head,
    rest,
    context.resolved[index].fields,
    `step ${ref.source}`,
  );
}

function checkTemplateString(
  value: string,
  path: string,
  context: TemplateContext,
  errors: string[],
): void {
  if (!value.includes("{{")) return;

  const malformed = findMalformedTemplates(value);
  for (const raw of malformed) {
    errors.push(
      `${path}: malformed template ${raw} — use {{trigger.field}} or {{sN.field}}.`,
    );
  }

  const refs = parseRefs(value);
  if (refs.length === 0 && malformed.length === 0) {
    errors.push(`${path}: unclosed template — missing "}}".`);
  }
  for (const ref of refs) {
    const resolved = resolveRef(ref, context);
    if (resolved.error) {
      errors.push(`${path}: ${ref.raw}: ${resolved.error}`);
    }
  }
}

function walkTemplates(
  value: Json,
  path: string,
  context: TemplateContext,
  errors: string[],
): void {
  if (typeof value === "string") {
    checkTemplateString(value, path, context, errors);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) =>
      walkTemplates(item, `${path}[${index}]`, context, errors),
    );
    return;
  }
  if (value !== null && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      walkTemplates(child, `${path}.${key}`, context, errors);
    }
  }
}

/** String form of a placeholder, for templates embedded inside a larger value. */
function inlinePlaceholder(field: FieldSpec | undefined): string {
  switch (field?.type) {
    case "number":
      return "0";
    case "boolean":
      return "false";
    case "date":
      return "2026-01-01";
    case "datetime":
      return "2026-01-01T00:00:00.000Z";
    case "email":
      return "a@example.com";
    case "url":
      return "https://example.com";
    default:
      return "value";
  }
}

/**
 * Typed placeholder for a whole-template value (keeps the referenced type).
 * Only used for a value sitting directly in a typed input field: values inside
 * arrays/objects are stringified, because their container schema decides.
 */
function typedPlaceholder(field: FieldSpec | undefined): Json {
  switch (field?.type) {
    case "number":
      return 0;
    case "boolean":
      return false;
    case "date":
      return "2026-01-01";
    case "datetime":
      return "2026-01-01T00:00:00.000Z";
    case "url":
      return "https://example.com";
    case "email":
      return "a@example.com";
    case "string[]":
      return [];
    case "object":
      return {};
    case "object[]":
      return [];
    default:
      return "value";
  }
}

function substituteTemplates(
  value: Json,
  resolver: (ref: TemplateRef) => FieldSpec | undefined,
  typed: boolean,
): Json {
  if (typeof value === "string") {
    if (!value.includes("{{")) return value;
    const refs = parseRefs(value);
    if (refs.length === 0) return value;
    if (typed && isWholeTemplate(value)) {
      return typedPlaceholder(resolver(refs[0]));
    }
    let replaced = value;
    for (const ref of refs) {
      replaced = replaced.replaceAll(
        ref.raw,
        inlinePlaceholder(resolver(ref)),
      );
    }
    return replaced;
  }
  if (Array.isArray(value)) {
    return value.map((item) => substituteTemplates(item, resolver, false));
  }
  if (value !== null && typeof value === "object") {
    const object: JsonObject = {};
    for (const [key, child] of Object.entries(value)) {
      object[key] = substituteTemplates(child, resolver, false);
    }
    return object;
  }
  return value;
}

/** Types whose runtime values are strings, so a placeholder must stay a string. */
function isStringLike(type: FieldSpec["type"] | undefined): boolean {
  return (
    type === "string" ||
    type === "email" ||
    type === "url" ||
    type === "date" ||
    type === "datetime" ||
    type === undefined
  );
}

function substituteInput(
  input: JsonObject,
  specs: FieldSpec[],
  resolver: (ref: TemplateRef) => FieldSpec | undefined,
): JsonObject {
  const object: JsonObject = {};
  for (const [key, value] of Object.entries(input)) {
    const spec = specs.find((candidate) => candidate.name === key);
    if (typeof value === "string" && spec && isStringLike(spec.type)) {
      // A string input always receives text, even when the referenced field is
      // a number/object (the runner interpolates into the string).
      object[key] = substituteTemplates(value, resolver, false);
      continue;
    }
    object[key] = substituteTemplates(value, resolver, true);
  }
  return object;
}

function outputFieldsFor(step: WorkflowStep, action: ActionDef): FieldSpec[] {
  const fields = [...action.outputFields];
  if (action.dynamicOutputFields) {
    try {
      for (const dynamic of action.dynamicOutputFields(step.input)) {
        if (!fields.some((field) => field.name === dynamic.name)) {
          fields.push(dynamic);
        }
      }
    } catch {
      // A bad dynamic input is already reported by the inputSchema check.
    }
  }
  return fields;
}


function checkInputValue(
  value: Json,
  spec: FieldSpec,
  stepId: string,
  errors: string[],
): void {
  const path = `${stepId}.input.${spec.name}`;
  if (!literalValueAllowed(value, spec)) {
    const allowed = spec.allowedTemplates?.length
      ? ` (only ${spec.allowedTemplates.join(", ")} is allowed)`
      : "";
    errors.push(
      `${path}: must be a literal value — {{templates}} are not allowed here${allowed}.`,
    );
  }
}

function checkStepInputs(
  step: WorkflowStep,
  action: ActionDef,
  context: TemplateContext,
  errors: string[],
): void {
  const specs = action.inputFields;
  const known = new Set(specs.map((spec) => spec.name));

  for (const key of Object.keys(step.input)) {
    if (!known.has(key)) {
      errors.push(
        `${step.id}.input: unknown field "${key}" (allowed: ${fieldNames(specs)}).`,
      );
    }
  }
  for (const spec of specs) {
    // Catalogs in the wild mark optional inputs either `required: false` or by
    // omitting the flag; only an explicit `required: true` is enforced here.
    // The inputSchema check below still catches any other missing value.
    if (spec.required === true && !(spec.name in step.input)) {
      errors.push(`${step.id}.input: missing required field "${spec.name}".`);
    }
    if (spec.name in step.input) {
      checkInputValue(step.input[spec.name], spec, step.id, errors);
    }
  }

  walkTemplates(step.input, `${step.id}.input`, context, errors);
  if (step.when) {
    walkTemplates(step.when as unknown as Json, `${step.id}.when`, context, errors);
  }

  const substituted = substituteInput(step.input, specs, (ref) => {
    return resolveRef(ref, context).field;
  });
  const parsed = action.inputSchema.safeParse(substituted);
  if (!parsed.success) {
    errors.push(...formatIssues(`${step.id}.input`, parsed.error));
  }
}

/** Validate a compiled workflow against the integrations currently registered. */
export function validateWorkflow(
  workflow: Workflow,
  integrations: Integration[],
): ValidationResult {
  const errors: string[] = [];
  const triggers = new Map<string, TriggerDef>();
  const actions = new Map<string, ActionDef>();
  for (const integration of integrations) {
    for (const trigger of integration.triggers) triggers.set(trigger.type, trigger);
    for (const action of integration.actions) actions.set(action.type, action);
  }

  if ((workflow.version as number) !== 2) {
    errors.push("workflow.version must be 2.");
  }

  errors.push(...exfiltrationViolations(workflow));

  const trigger = triggers.get(workflow.trigger.type);
  if (!trigger) {
    errors.push(
      `unknown trigger type "${workflow.trigger.type}" (available: ${typeNames(triggers)}).`,
    );
  } else {
    const parsed = trigger.configSchema.safeParse(workflow.trigger.config);
    if (!parsed.success) {
      errors.push(...formatIssues("trigger.config", parsed.error));
    }
  }

  if (workflow.steps.length < 1 || workflow.steps.length > 10) {
    errors.push(
      `workflow.steps: 1 to 10 steps are allowed (got ${workflow.steps.length}).`,
    );
  }
  const ids = workflow.steps.map((step) => step.id);
  const expected = workflow.steps.map((_, index) => `s${index + 1}`);
  if (ids.some((id, index) => id !== expected[index])) {
    errors.push(
      `step ids must be s1..s${workflow.steps.length} in order (got ${
        ids.length > 0 ? ids.join(", ") : "none"
      }).`,
    );
  }

  const context: TemplateContext = {
    trigger,
    triggerFields: trigger?.outputFields ?? [],
    resolved: [],
    allStepIds: ids,
  };

  for (const step of workflow.steps) {
    const action = actions.get(step.type);
    if (!action) {
      errors.push(
        `${step.id}: unknown step type "${step.type}" (available: ${typeNames(actions)}).`,
      );
      continue;
    }
    checkStepInputs(step, action, context, errors);
    context.resolved.push({ step, fields: outputFieldsFor(step, action) });
  }

  const unique = [...new Set(errors)];
  return unique.length > 0 ? { ok: false, errors: unique } : { ok: true };
}
