/**
 * Template reference grammar shared by the compiler/validator and the runner.
 * Orchestrator-owned.
 *
 *   {{trigger.subject}}      trigger output field
 *   {{s1.amount}}            output field of step s1 (must be an EARLIER step)
 *   {{s1.items.0.name}}      nested path (object / array index)
 *
 * Whitespace inside the braces is allowed: {{ s1.amount }}.
 */

export type TemplateRef = {
  /** Exact matched text, e.g. "{{ s1.amount }}" */
  raw: string;
  /** "trigger" or a step id like "s1" */
  source: string;
  /** Path segments after the source, e.g. ["items", "0", "name"] */
  path: string[];
};

export const TEMPLATE_RE =
  /\{\{\s*(trigger|s\d+)((?:\.[A-Za-z0-9_]+)+)\s*\}\}/g;

/** Any `{{` … `}}` at all — used to detect malformed templates. */
export const ANY_BRACES_RE = /\{\{[^}]*\}\}/g;

export function parseRefs(value: string): TemplateRef[] {
  const refs: TemplateRef[] = [];
  for (const match of value.matchAll(TEMPLATE_RE)) {
    refs.push({
      raw: match[0],
      source: match[1],
      path: match[2].slice(1).split("."),
    });
  }
  return refs;
}

/** True if the string is exactly one template, e.g. "{{s1.amount}}" (keeps the value's type). */
export function isWholeTemplate(value: string): boolean {
  const trimmed = value.trim();
  const refs = parseRefs(trimmed);
  return refs.length === 1 && refs[0].raw === trimmed;
}

/** Brace expressions that are NOT valid refs (typos like {{s1}} or {{email.subject}}). */
export function findMalformedTemplates(value: string): string[] {
  const valid = new Set(parseRefs(value).map((ref) => ref.raw));
  return [...value.matchAll(ANY_BRACES_RE)]
    .map((match) => match[0])
    .filter((raw) => !valid.has(raw));
}
