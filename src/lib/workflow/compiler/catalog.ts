/**
 * Render the integration catalog into compact text the compiler LLM reads.
 *
 * Two renderings keep the compiler inside free-tier token limits:
 *   - `renderIndex` is the routing view: one line per integration with its id,
 *     title, a short description, and trigger/action TYPE names only.
 *   - `renderCatalog` is the detailed view for the few integrations chosen by
 *     routing. One line per field, no JSON schemas.
 *
 * Descriptions are trimmed by the renderer (never by editing integrations):
 * field descriptions are capped at `FIELD_DESCRIPTION_LIMIT` chars and
 * integration descriptions in the index at `INDEX_DESCRIPTION_LIMIT`.
 */
import type { ActionDef, FieldSpec, Integration, TriggerDef } from "@/lib/workflow/types";

/** ~2.4x shorter than a JSON schema dump of the same catalog. */
export const CATALOG_TOKEN_BUDGET = 3200;
/** Stage-1 routing index: 10 integrations must fit in this budget. */
export const INDEX_TOKEN_BUDGET = 700;
/** Longest field description kept in the detailed catalog. */
export const FIELD_DESCRIPTION_LIMIT = 80;
/** Longest trigger/action description kept in the detailed catalog. */
export const DEF_DESCRIPTION_LIMIT = 160;
/** Longest description kept in the routing index. */
export const INDEX_DESCRIPTION_LIMIT = 90;

const HEADER = [
  "INTEGRATION CATALOG — use ONLY these types and fields.",
  'Field format: name:type (description; "?" = optional; "untrusted" = third-party text, safe only for ai.* steps or non-literalOnly inputs; "literal only" = must be typed by the user, never a {{template}} unless the field lists allowed templates).',
].join("\n");

/**
 * Deterministic keyword preselection. Data-driven add-ons: every integration
 * also matches its own id and the words in its title, so new integrations work
 * without touching this table.
 */
export const INTEGRATION_KEYWORD_HINTS: Record<string, readonly string[]> = {
  gmail: [
    "email",
    "emails",
    "gmail",
    "inbox",
    "mail",
    "newsletter",
    "newsletters",
    "attachment",
    "forward",
    "reply",
    "send email",
    "send an email",
    "unsubscribe",
    "delete email",
    "delete emails",
    "trash",
  ],
  calendar: [
    "calendar",
    "meeting",
    "meetings",
    "event",
    "events",
    "appointment",
    "standup",
  ],
  push: ["notify", "notification", "notifications", "push", "alert", "remind me"],
  schedule: [
    "every day",
    "every week",
    "every morning",
    "every evening",
    "every night",
    "daily",
    "weekly",
    "monthly",
    "cron",
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
    "sunday",
    "at 8am",
    "at 9am",
  ],
  ios: [
    "sms",
    "text",
    "texts",
    "texting",
    "text message",
    "message",
    "messages",
    "iphone",
    "shortcut",
    "shortcuts",
    "upi",
    "debited",
    "credited",
    "otp",
    "pnr",
    "battery",
    "charger",
    "charging",
    "plug in",
    "unplug",
  ],
  markets: [
    "stock",
    "stocks",
    "share price",
    "share prices",
    "nifty",
    "sensex",
    "bitcoin",
    "crypto",
    "btc",
    "nse",
    "bse",
    "market",
    "markets",
    "price alert",
  ],
  sheets: ["sheet", "sheets", "spreadsheet", "row", "rows", "expenses sheet"],
  youtube: ["youtube", "channel", "video", "videos"],
  drive: ["drive", "file", "files", "folder"],
  telegram: ["telegram", "chat"],
  reddit: ["reddit", "subreddit"],
};

const TITLE_STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "your",
  "from",
  "this",
  "that",
]);

/** Rough token estimate for budgeting (English + code ≈ 4 chars/token). */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/** Trim to `limit` chars at a word boundary, keeping one line. */
export function shortenText(text: string, limit: number): string {
  const singleLine = text.replace(/\s+/g, " ").trim();
  if (singleLine.length <= limit) return singleLine;
  const cut = singleLine.slice(0, limit - 1);
  const lastSpace = cut.lastIndexOf(" ");
  const body = lastSpace > limit * 0.6 ? cut.slice(0, lastSpace) : cut;
  return `${body.trimEnd()}…`;
}

function renderField(field: FieldSpec, mode: "input" | "output"): string {
  const optional = mode === "input" && field.required === false ? "?" : "";
  const notes: string[] = [];
  if (field.description) {
    notes.push(shortenText(field.description, FIELD_DESCRIPTION_LIMIT));
  }
  if (field.enum?.length) notes.push(`one of ${field.enum.join("|")}`);
  if (mode === "input" && field.literalOnly) {
    notes.push(
      field.allowedTemplates?.length
        ? `literal only — only ${field.allowedTemplates.join(", ")} allowed`
        : "literal only — no {{templates}}",
    );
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

function fieldsSignature(fields: FieldSpec[]): string {
  return fields
    .map((field) => `${field.name}:${field.type}:${field.untrusted ? "u" : ""}`)
    .join("|");
}

function renderTrigger(trigger: TriggerDef, outputsAlias?: string): string {
  const lines = [
    `- ${trigger.type} — ${shortenText(trigger.description, DEF_DESCRIPTION_LIMIT)}`,
    `  config: ${renderFields(trigger.configFields, "input")}`,
    `  outputs: ${
      outputsAlias ? `same as ${outputsAlias}` : renderFields(trigger.outputFields, "output")
    }`,
  ];
  return lines.join("\n");
}

function renderAction(action: ActionDef, outputsAlias?: string): string {
  const sideEffect = action.sideEffect ? "yes" : "no";
  return [
    `- ${action.type} — ${shortenText(action.description, DEF_DESCRIPTION_LIMIT)} sideEffect: ${sideEffect}`,
    `  input: ${renderFields(action.inputFields, "input")}`,
    `  outputs: ${
      outputsAlias ? `same as ${outputsAlias}` : renderFields(action.outputFields, "output")
    }`,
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
  // Several triggers (and label actions) share identical output fields; render
  // the first and alias the rest to keep the catalog small.
  const seenOutputs = new Map<string, string>();
  const withAlias = (fields: FieldSpec[], type: string): string | undefined => {
    if (fields.length === 0) return undefined;
    const signature = fieldsSignature(fields);
    const alias = seenOutputs.get(signature);
    if (!alias) seenOutputs.set(signature, type);
    return alias;
  };
  lines.push("triggers:");
  lines.push(
    integration.triggers.length > 0
      ? integration.triggers
          .map((trigger) =>
            renderTrigger(trigger, withAlias(trigger.outputFields, trigger.type)),
          )
          .join("\n")
      : "- none",
  );
  lines.push("actions:");
  lines.push(
    integration.actions.length > 0
      ? integration.actions
          .map((action) =>
            renderAction(action, withAlias(action.outputFields, action.type)),
          )
          .join("\n")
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

function typeList(items: { type: string }[]): string {
  return items.length === 0 ? "none" : items.map((item) => item.type).join(", ");
}

/**
 * One line per integration: id, title, short description, trigger and action
 * type names only. Used by stage-1 routing; no field details.
 */
export function renderIndex(integrations: Integration[]): string {
  if (integrations.length === 0) return "(no integrations are available)";
  return integrations
    .map((integration) => {
      const description = shortenText(
        integration.description,
        INDEX_DESCRIPTION_LIMIT,
      );
      return `- ${integration.id} — ${integration.title}: ${description} | triggers: ${typeList(
        integration.triggers,
      )} | actions: ${typeList(integration.actions)}`;
    })
    .join("\n");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function keywordMatches(text: string, keyword: string): boolean {
  const needle = keyword.toLowerCase().trim();
  if (!needle) return false;
  if (needle.includes(" ")) return text.includes(needle);
  return new RegExp(`\\b${escapeRegExp(needle)}\\b`, "i").test(text);
}

function titleWords(title: string): string[] {
  return title
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length >= 3 && !TITLE_STOP_WORDS.has(word));
}

/**
 * Deterministically pre-select integration ids from the request text using
 * id/title matching plus the synonym table above. The compiler unions this
 * with stage-1 routing, so hints improve recall without being authoritative.
 */
export function matchIntegrationIds(
  text: string,
  integrations: Integration[],
): string[] {
  const lower = text.toLowerCase();
  const matched: string[] = [];
  for (const integration of integrations) {
    const keywords = [
      ...(INTEGRATION_KEYWORD_HINTS[integration.id] ?? []),
      integration.id,
      ...titleWords(integration.title),
    ];
    if (keywords.some((keyword) => keywordMatches(lower, keyword))) {
      matched.push(integration.id);
    }
  }
  return matched;
}
