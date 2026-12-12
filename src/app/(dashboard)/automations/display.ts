/**
 * Serializable presentation model for a v2 workflow.
 *
 * `WorkflowDisplay` is what the automations UI renders: a trigger card and a
 * numbered list of step cards with human-readable input summaries. Template
 * references (`{{trigger.subject}}`, `{{s1.amount}}`) become small chips, so a
 * user can see exactly which data each step uses.
 *
 * This module is pure: the registry is passed in and only read, and nothing
 * here is ever sent to the client except plain JSON.
 */
import { describeCondition } from "@/lib/workflow/describe";
import type { WorkflowRegistry } from "@/lib/workflow/registry";
import type {
  Condition,
  Json,
  JsonObject,
  Workflow,
} from "@/lib/workflow/types";

import type { CompileForUserResult } from "@/lib/pipeline/services";

const TEMPLATE_REF_RE = /\{\{\s*([^.}]+)\.([^}]+?)\s*\}\}/g;
const MAX_TEXT_SEGMENT = 120;
const MAX_SUMMARY = 160;

export type InputSegment =
  | { type: "text"; value: string }
  | {
      type: "ref";
      raw: string;
      source: string;
      path: string;
      /** e.g. "trigger · subject" or "step 1 · amount". */
      label: string;
    };

export type StepInputDisplay = {
  key: string;
  segments: InputSegment[];
};

export type WorkflowStepDisplay = {
  id: string;
  /** 1-based position, used as the card number. */
  n: number;
  type: string;
  title: string;
  summary: string;
  sideEffect: boolean;
  undoable: boolean;
  inputs: StepInputDisplay[];
};

export type TriggerDisplay = {
  type: string;
  title: string;
  integrationId: string;
  integrationTitle: string;
  /** e.g. `from: amazon.in · subject contains: delivered`. */
  configSummary: string;
};

export type WorkflowDisplay = {
  trigger: TriggerDisplay;
  steps: WorkflowStepDisplay[];
};

/** The compile result the UI consumes: the pipeline result plus display data. */
export type CompilePreview = Extract<CompileForUserResult, { ok: true }> & {
  display: WorkflowDisplay;
};

export type CompileActionData =
  | CompilePreview
  | Extract<CompileForUserResult, { ok: false }>;

/** Readable chip label for a template reference. */
export function refLabel(source: string, path: string): string {
  const step = /^s(\d+)$/.exec(source);
  const sourceLabel = source === "trigger" ? "trigger" : step ? `step ${step[1]}` : source;
  return `${sourceLabel} · ${path.replace(/_/g, " ").trim()}`;
}

function truncate(value: string, max: number): string {
  const clean = value.trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

function textSegment(value: string): InputSegment {
  return { type: "text", value: truncate(value, MAX_TEXT_SEGMENT) };
}

/**
 * Split a string into literal text and template-reference chips. A string with
 * no references is returned as one text segment, so the caller always has
 * something to render.
 */
export function splitSegments(value: string): InputSegment[] {
  const segments: InputSegment[] = [];
  let last = 0;

  for (const match of value.matchAll(TEMPLATE_REF_RE)) {
    const start = match.index ?? 0;
    if (start > last) segments.push(textSegment(value.slice(last, start)));
    const source = match[1];
    const path = match[2];
    segments.push({
      type: "ref",
      raw: match[0],
      source,
      path,
      label: refLabel(source, path),
    });
    last = start + match[0].length;
  }

  if (last < value.length) segments.push(textSegment(value.slice(last)));
  if (segments.length === 0) segments.push(textSegment(value));
  return segments;
}

function isCondition(value: Json): value is Condition {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return typeof (value as Record<string, Json>).left === "string";
}

function conditionText(conditions: Condition[]): string {
  if (conditions.length === 0) return "no conditions";
  return conditions
    .map((condition) => {
      try {
        return describeCondition(condition);
      } catch {
        return condition.left;
      }
    })
    .join(" and ");
}

function valueSegments(value: Json): InputSegment[] {
  if (value === null || value === undefined) return [textSegment("none")];

  if (typeof value === "string") {
    return splitSegments(value);
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return [textSegment(String(value))];
  }

  if (Array.isArray(value)) {
    if (value.length === 0) return [textSegment("none")];
    if (value.every((item): item is string => typeof item === "string")) {
      return [textSegment(value.join(", "))];
    }
    if (value.every(isCondition)) {
      return [textSegment(conditionText(value as Condition[]))];
    }
    const named = value
      .map((item) =>
        item && typeof item === "object" && !Array.isArray(item)
          ? (item as JsonObject).name
          : null,
      )
      .filter((name): name is string => typeof name === "string");
    if (named.length === value.length) {
      return [textSegment(named.join(", "))];
    }
    return [textSegment(`${value.length} item${value.length === 1 ? "" : "s"}`)];
  }

  // A plain object: describe it as a condition when possible, otherwise keep it
  // short (raw JSON could be large or contain untrusted text).
  if (isCondition(value)) {
    return [textSegment(conditionText([value as Condition]))];
  }
  const keys = Object.keys(value);
  return [
    textSegment(
      keys.length === 1 ? `1 field: ${keys[0]}` : `${keys.length} fields`,
    ),
  ];
}

/**
 * Turn a step's `input` into an ordered, renderable list. Only a short summary
 * per key is produced; nested objects never leak their whole contents into the
 * UI.
 */
export function summarizeStepInput(input: JsonObject): StepInputDisplay[] {
  return Object.entries(input).map(([key, value]) => ({
    key,
    segments: valueSegments(value),
  }));
}

function humanizeKey(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .toLowerCase()
    .trim();
}

function humanizeType(type: string): string {
  return type
    .split(".")
    .pop()
    ?.replace(/[_-]+/g, " ")
    .trim() || type;
}

function formatConfigValue(value: Json): string {
  if (Array.isArray(value)) {
    return value
      .map((item) =>
        item !== null && typeof item === "object"
          ? JSON.stringify(item)
          : String(item),
      )
      .join(", ");
  }
  if (value !== null && typeof value === "object") {
    return `${Object.keys(value).length} field(s)`;
  }
  return String(value);
}

function configSummary(config: JsonObject): string {
  const parts = Object.entries(config)
    .filter(([, value]) => value !== null && value !== undefined && value !== "")
    .map(([key, value]) => `${humanizeKey(key)}: ${formatConfigValue(value)}`);
  return parts.join(" · ");
}

/**
 * Build the trigger + step presentation for a workflow. Unknown actions (e.g. a
 * row saved by a newer deploy) degrade to a readable type name instead of
 * throwing.
 */
export function buildWorkflowDisplay(
  workflow: Workflow,
  registry: WorkflowRegistry,
): WorkflowDisplay {
  const integrationId = workflow.trigger.type.split(".")[0] || workflow.trigger.type;
  const integration = registry
    .listIntegrations()
    .find((candidate) => candidate.id === integrationId);

  let triggerTitle = workflow.trigger.type;
  try {
    triggerTitle = registry.getTrigger(workflow.trigger.type).title;
  } catch {
    // Keep the raw type as a fallback.
  }

  return {
    trigger: {
      type: workflow.trigger.type,
      title: triggerTitle,
      integrationId,
      integrationTitle: integration?.title ?? integrationId,
      configSummary: configSummary(workflow.trigger.config) || "any event",
    },
    steps: workflow.steps.map((step, index) => {
      let title = humanizeType(step.type);
      let summary = "";
      let sideEffect = false;
      let undoable = false;
      try {
        const action = registry.getAction(step.type);
        title = action.title;
        summary = truncate(action.description, MAX_SUMMARY);
        sideEffect = action.sideEffect;
        undoable = action.undoable;
      } catch {
        // Unknown action: keep the fallback title.
      }

      return {
        id: step.id,
        n: index + 1,
        type: step.type,
        title,
        summary,
        sideEffect,
        undoable,
        inputs: summarizeStepInput(step.input),
      };
    }),
  };
}
