/**
 * Enforce `literalOnly` input fields on a RAW (unresolved) step input.
 *
 * Shared by the compiler's static validator and the runner, so the rule holds
 * even for workflows that never passed through the compiler (e.g. a tampered
 * save request or an old stored row). Untrusted data must never choose where
 * data goes: recipients, URLs, sheet names, chat ids.
 */
import type { ActionDef, FieldSpec, Json, JsonObject } from "@/lib/workflow/types";

function containsTemplate(value: Json | undefined): boolean {
  if (typeof value === "string") return value.includes("{{");
  if (Array.isArray(value)) return value.some((item) => containsTemplate(item));
  if (value && typeof value === "object") {
    return Object.values(value).some((item) => containsTemplate(item as Json));
  }
  return false;
}

/** True when the raw value respects the field's literal-only rule. */
export function literalValueAllowed(value: Json | undefined, spec: FieldSpec): boolean {
  if (!spec.literalOnly || value === undefined || value === null) return true;
  if (!containsTemplate(value)) return true;
  const allowed = spec.allowedTemplates ?? [];
  return typeof value === "string" && allowed.includes(value.trim());
}

/** Error messages for every literal-only violation in a step's raw input. */
export function literalOnlyViolations(
  stepId: string,
  input: JsonObject,
  action: Pick<ActionDef, "inputFields">,
): string[] {
  const errors: string[] = [];
  for (const spec of action.inputFields) {
    if (!literalValueAllowed(input[spec.name], spec)) {
      const allowed = spec.allowedTemplates?.length
        ? ` (only ${spec.allowedTemplates.join(", ")} is allowed)`
        : "";
      errors.push(
        `${stepId}.input.${spec.name}: must be a literal value — {{templates}} are not allowed here${allowed}.`,
      );
    }
  }
  return errors;
}
