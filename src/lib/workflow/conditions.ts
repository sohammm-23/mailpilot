/**
 * Deterministic condition evaluation for `filter` and `when`.
 *
 * `Condition.left` is usually a template (`"{{s1.amount}}"`), so this module
 * resolves it against the run scope before comparing. No code is evaluated.
 *
 * Coercion is deliberately forgiving because data arrives from many apps:
 * - numeric comparisons strip currency symbols, commas and surrounding text
 *   ("₹1,299.50" → 1299.5);
 * - string comparisons are case-insensitive;
 * - `matches_domain` accepts an email address, an `@domain`, or a bare domain
 *   and matches exact domains and subdomains;
 * - `exists`/`not_exists` treat "", null and undefined as missing.
 */
import { resolveTemplateValue, type TemplateScope } from "@/lib/workflow/template";
import type { Condition, ConditionOp, Json } from "@/lib/workflow/types";

export type ConditionMode = "all" | "any";

export type ConditionEvaluation = {
  pass: boolean;
  /** Human-readable explanation for every condition that was checked. */
  reasons: string[];
};

const BOOLEAN_TRUE = new Set(["true", "1", "yes", "y", "on"]);
const BOOLEAN_FALSE = new Set([
  "",
  "0",
  "false",
  "no",
  "n",
  "off",
  "null",
  "undefined",
]);

function isMissing(value: Json | undefined): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") return value.trim() === "";
  return false;
}

/** Turn any JSON value into text for string operations. */
function asText(value: Json | undefined): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return JSON.stringify(value);
}

/**
 * Parse a number from a number or a messy string. Currency symbols, commas,
 * units and other noise are ignored; the first signed decimal is used.
 */
export function toNumber(value: Json | undefined): number {
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value === null || value === undefined) return Number.NaN;
  if (typeof value !== "string") return Number.NaN;

  const compact = value.replace(/,/g, "");
  const match = /-?\d+(?:\.\d+)?/.exec(compact);
  if (!match) return Number.NaN;

  const parsed = Number(match[0]);
  if (!Number.isFinite(parsed)) return Number.NaN;

  // Accounting style "(1,299)" means a negative amount.
  const parenthesised = /^\(.*\)$/.test(value.trim());
  return parenthesised ? -Math.abs(parsed) : parsed;
}

function text(value: Json | undefined): string {
  return asText(value).toLowerCase();
}

function toBoolean(value: Json | undefined): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0 && !Number.isNaN(value);
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (BOOLEAN_TRUE.has(normalized)) return true;
    if (BOOLEAN_FALSE.has(normalized)) return false;
    return true;
  }
  if (Array.isArray(value)) return value.length > 0;
  if (value === null || value === undefined) return false;
  return Object.keys(value).length > 0;
}

/** Pull a lowercase host out of an email, URL or bare domain. */
export function extractDomain(value: Json | undefined): string | null {
  const raw = asText(value).trim().toLowerCase();
  if (!raw) return null;

  if (/^[a-z][a-z0-9+.-]*:\/\//.test(raw)) {
    try {
      return normalizeDomain(new URL(raw).hostname);
    } catch {
      return null;
    }
  }

  const at = raw.lastIndexOf("@");
  return normalizeDomain(at === -1 ? raw : raw.slice(at + 1));
}

function normalizeDomain(raw: string): string {
  return raw
    .replace(/[<>]/g, "")
    .replace(/^\.+/, "")
    .replace(/\.+$/, "")
    .split(":")[0]
    .trim();
}

function domainMatches(left: Json | undefined, right: Json | undefined): boolean {
  const leftDomain = extractDomain(left);
  const rightDomain = extractDomain(right);
  if (!leftDomain || !rightDomain) return false;
  return (
    leftDomain === rightDomain || leftDomain.endsWith(`.${rightDomain}`)
  );
}

function equals(left: Json | undefined, right: Condition["right"]): boolean {
  if (Array.isArray(right)) {
    return Array.isArray(left) && JSON.stringify(left) === JSON.stringify(right);
  }
  if (typeof right === "boolean") return toBoolean(left) === right;
  if (typeof right === "number") {
    const numeric = toNumber(left);
    return Number.isFinite(numeric) && numeric === right;
  }
  if (right === undefined) return isMissing(left);
  return text(left) === text(right);
}

function containsValue(left: Json | undefined, right: Condition["right"]): boolean {
  if (isMissing(left)) return false;
  return text(left).includes(text(right));
}

function evaluateOne(value: Json | undefined, cond: Condition): boolean {
  switch (cond.op) {
    case "eq":
      return equals(value, cond.right);
    case "neq":
      return !equals(value, cond.right);
    case "gt":
      return toNumber(value) > toNumber(cond.right as Json | undefined);
    case "gte":
      return toNumber(value) >= toNumber(cond.right as Json | undefined);
    case "lt":
      return toNumber(value) < toNumber(cond.right as Json | undefined);
    case "lte":
      return toNumber(value) <= toNumber(cond.right as Json | undefined);
    case "contains":
      return containsValue(value, cond.right);
    case "not_contains":
      return !containsValue(value, cond.right);
    case "starts_with":
      return !isMissing(value) && text(value).startsWith(text(cond.right));
    case "ends_with":
      return !isMissing(value) && text(value).endsWith(text(cond.right));
    case "matches_domain":
      return domainMatches(value, cond.right as Json | undefined);
    case "exists":
      return !isMissing(value);
    case "not_exists":
      return isMissing(value);
    case "is_true":
      return toBoolean(value);
    case "is_false":
      return !toBoolean(value);
    case "in":
      return Array.isArray(cond.right)
        ? cond.right.some((candidate) => equals(value, candidate))
        : false;
    default:
      return false;
  }
}

function describe(
  cond: Condition,
  value: Json | undefined,
  pass: boolean,
): string {
  const right =
    cond.right === undefined ? "" : ` ${JSON.stringify(cond.right)}`;
  const actual =
    value === undefined
      ? "missing"
      : typeof value === "string"
        ? JSON.stringify(value)
        : JSON.stringify(value);
  return `${cond.left} ${cond.op}${right} → ${pass ? "pass" : "fail"} (${actual})`;
}

/**
 * Evaluate a condition list. `mode: "all"` requires every condition; `mode:
 * "any"` requires at least one. An empty list passes (no constraint).
 */
export function evaluateConditions(
  conditions: Condition[],
  scope: TemplateScope,
  mode: ConditionMode,
): ConditionEvaluation {
  if (conditions.length === 0) {
    return { pass: true, reasons: [] };
  }

  const reasons: string[] = [];
  let pass = mode === "all";

  for (const condition of conditions) {
    const value = resolveTemplateValue(condition.left, scope);
    const result = evaluateOne(value, condition);
    reasons.push(describe(condition, value, result));

    if (mode === "all" && !result) pass = false;
    if (mode === "any" && result) pass = true;
  }

  return { pass, reasons };
}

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

/** True when `op` is one of the contract's condition operators. */
export function isConditionOp(value: string): value is ConditionOp {
  return (CONDITION_OPS as readonly string[]).includes(value);
}
