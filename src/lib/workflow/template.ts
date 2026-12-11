/**
 * Template resolution for v2 workflows.
 *
 * A template is `{{trigger.field}}` or `{{s1.field}}` (see
 * `template-syntax.ts`). This module only *reads* JSON scope values — it never
 * evaluates code, expressions or anything user-controlled.
 *
 * Typing rules:
 * - A value that is exactly one template keeps the referenced value's type
 *   (a number stays a number, an array stays an array).
 * - Templates embedded in a larger string are stringified (numbers plain,
 *   `null`/`undefined` become "").
 * - A missing path yields `null` for whole templates and "" when embedded.
 */
import type {
  Json,
  JsonObject,
} from "@/lib/workflow/types";
import {
  isWholeTemplate,
  parseRefs,
  type TemplateRef,
} from "@/lib/workflow/template-syntax";

export type TemplateScope = {
  trigger: JsonObject;
  /** Outputs of earlier steps; a skipped/not-yet-run step is `null`. */
  steps: Record<string, JsonObject | null>;
};

/** Read a nested path (object keys and numeric array indexes) from JSON. */
export function getPath(
  root: Json | null | undefined,
  path: string[],
): Json | undefined {
  let current: Json | null | undefined = root;

  for (const segment of path) {
    if (current === null || current === undefined) return undefined;

    if (Array.isArray(current)) {
      if (!/^\d+$/.test(segment)) return undefined;
      current = current[Number(segment)];
      continue;
    }

    if (typeof current === "object") {
      current = (current as JsonObject)[segment];
      continue;
    }

    // A primitive cannot be traversed any further.
    return undefined;
  }

  return current ?? undefined;
}

function resolveRef(ref: TemplateRef, scope: TemplateScope): Json | undefined {
  if (ref.source === "trigger") {
    return getPath(scope.trigger, ref.path);
  }

  const stepOutput = scope.steps[ref.source];
  if (!stepOutput) return undefined;
  return getPath(stepOutput, ref.path);
}

/** Stringify a resolved value for embedding inside a larger string. */
function embedValue(value: Json | undefined): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  // Arrays/objects are serialised so a stray template cannot crash a run.
  return JSON.stringify(value);
}

/**
 * Resolve a value that may be a whole template (`{{s1.amount}}`) or a string
 * containing templates. Whole templates preserve the referenced type; embedded
 * ones return a string.
 */
export function resolveTemplateValue(
  value: string,
  scope: TemplateScope,
): Json {
  const trimmed = value.trim();

  if (isWholeTemplate(trimmed)) {
    const [ref] = parseRefs(trimmed);
    if (!ref) return null;
    return resolveRef(ref, scope) ?? null;
  }

  return resolveString(value, scope);
}

/** Interpolate every valid template in a string. */
export function resolveString(value: string, scope: TemplateScope): string {
  const refs = parseRefs(value);
  if (refs.length === 0) return value;

  let result = "";
  let cursor = 0;

  for (const ref of refs) {
    const index = value.indexOf(ref.raw, cursor);
    if (index === -1) continue;
    result += value.slice(cursor, index);
    result += embedValue(resolveRef(ref, scope));
    cursor = index + ref.raw.length;
  }

  result += value.slice(cursor);
  return result;
}

function resolveJson(value: Json, scope: TemplateScope): Json {
  if (typeof value === "string") return resolveTemplateValue(value, scope);

  if (Array.isArray(value)) {
    return value.map((item) => resolveJson(item, scope));
  }

  if (value !== null && typeof value === "object") {
    const result: JsonObject = {};
    for (const [key, child] of Object.entries(value)) {
      result[key] = resolveJson(child, scope);
    }
    return result;
  }

  return value;
}

/**
 * Deep-resolve templates in an object of step input. Returns a new object;
 * the input is never mutated.
 */
export function resolveTemplates(
  input: JsonObject,
  scope: TemplateScope,
): JsonObject {
  const result: JsonObject = {};
  for (const [key, value] of Object.entries(input)) {
    result[key] = resolveJson(value, scope);
  }
  return result;
}
