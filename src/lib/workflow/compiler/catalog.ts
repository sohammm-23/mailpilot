/**
 * Render the integration catalog into compact text the compiler LLM reads.
 *
 * Token budget: free-tier models allow ~8k input tokens/minute and the system
 * prompt also carries rules + few-shot examples, so the catalog must stay
 * small. One line per field, no JSON schemas. A catalog with 6 integrations
 * and 8 actions each (plus one trigger, 2 input + 2 output fields per action)
 * must stay under `CATALOG_TOKEN_BUDGET`; see catalog.test.ts.
 */
import type { ActionDef, FieldSpec, Integration, TriggerDef } from "@/lib/workflow/types";

/** ~2.4x shorter than a JSON schema dump of the same catalog. */
export const CATALOG_TOKEN_BUDGET = 3200;

const HEADER = [
  "INTEGRATION CATALOG — use ONLY these types and fields.",
  'Field format: name:type (description; "?" = optional; "untrusted" = third-party text, safe only for ai.* steps or non-literalOnly inputs; "literal only" = never a {{template}}).',
].join("\n");

/** Rough token estimate for budgeting (English + code ≈ 4 chars/token). */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function renderField(field: FieldSpec, mode: "input" | "output"): string {
  const optional = mode === "input" && field.required === false ? "?" : "";
  const notes: string[] = [];
  if (field.description) notes.push(field.description);
  if (field.enum?.length) notes.push(`one of: ${field.enum.join("|")}`);
  if (mode === "input" && field.literalOnly) {
    notes.push("literal only — no {{templates}}");
  }
  if (mode === "output" && field.untrusted) notes.push("untrusted");
  const base = `${field.name}${optional}:${field.type}`;
  return notes.length > 0 ? `${base} (${notes.join("; ")})` : base;
}

function renderFields(
  fields: FieldSpec[],
  mode: "input" | "output",
): string {
  return fields.length === 0
    ? "none"
    : fields.map((field) => renderField(field, mode)).join(", ");
}

function renderTrigger(trigger: TriggerDef): string {
  const lines = [
    `- ${trigger.type} — ${trigger.description}`,
    `  config: ${renderFields(trigger.configFields, "input")}`,
    `  outputs: ${renderFields(trigger.outputFields, "output")}`,
  ];
  return lines.join("\n");
}

function renderAction(action: ActionDef): string {
  const sideEffect = action.sideEffect ? "yes" : "no";
  return [
    `- ${action.type} — ${action.description} sideEffect: ${sideEffect}`,
    `  input: ${renderFields(action.inputFields, "input")}`,
    `  outputs: ${renderFields(action.outputFields, "output")}`,
  ].join("\n");
}

function renderIntegration(integration: Integration): string {
  const lines = [
    `### ${integration.id} — ${integration.title} (connection: ${integration.connection})`,
    integration.description,
  ];
  if (integration.limitations?.length) {
    lines.push(`limits: ${integration.limitations.join("; ")}`);
  }
  lines.push("triggers:");
  lines.push(
    integration.triggers.length > 0
      ? integration.triggers.map(renderTrigger).join("\n")
      : "- none",
  );
  lines.push("actions:");
  lines.push(
    integration.actions.length > 0
      ? integration.actions.map(renderAction).join("\n")
      : "- none",
  );
  return lines.join("\n");
}

/** Render every registered integration as compact, token-efficient text. */
export function renderCatalog(integrations: Integration[]): string {
  if (integrations.length === 0) {
    return `${HEADER}\n\n(no integrations are available)`;
  }
  const body = integrations.map(renderIntegration).join("\n\n");
  return `${HEADER}\n\n${body}`;
}
