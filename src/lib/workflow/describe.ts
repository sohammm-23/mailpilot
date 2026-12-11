/**
 * Deterministic plain-English rendering of a v2 workflow.
 *
 * Used by the UI (compile preview) and the migration script. It never calls an
 * LLM: titles come from the integration registry, condition text is derived
 * from the condition operators. The goal is a short, readable sentence, not a
 * perfect grammar engine.
 */
import type { WorkflowRegistry } from "@/lib/workflow/registry";
import type {
  Condition,
  Json,
  JsonObject,
  Workflow,
  WorkflowStep,
} from "@/lib/workflow/types";

function lowerFirst(value: string): string {
  return value.length === 0 ? value : value[0].toLowerCase() + value.slice(1);
}

function rightText(right: Condition["right"]): string {
  if (right === undefined) return "";
  if (typeof right === "string") return `"${right}"`;
  return JSON.stringify(right);
}

/** Readable label for a condition's (usually templated) left side. */
function leftText(left: string): string {
  const whole = /^\{\{\s*([^.}]+)\.([^}]+?)\s*\}\}$/.exec(left.trim());
  if (!whole) return left;
  const [, source, path] = whole;
  const prettyPath = path.replace(/\./g, " ").replace(/_/g, " ");

  if (source === "trigger") {
    return `the ${prettyPath}`;
  }
  const stepNumber = /^s(\d+)$/.exec(source)?.[1];
  return stepNumber ? `the ${prettyPath} from step ${stepNumber}` : prettyPath;
}

function isAnswerCondition(condition: Condition): boolean {
  return /\.answer\s*\}\}$/.test(condition.left.trim());
}

function hasAttachmentCondition(condition: Condition): boolean {
  return /\.hasAttachment\s*\}\}$/.test(condition.left.trim());
}

/** Plain-English phrase for one condition, e.g. `the subject contains "invoice"`. */
export function describeCondition(condition: Condition): string {
  const label = leftText(condition.left);

  switch (condition.op) {
    case "is_true":
      if (isAnswerCondition(condition)) return "yes";
      if (hasAttachmentCondition(condition)) return "it has an attachment";
      return `${label} is true`;
    case "is_false":
      if (isAnswerCondition(condition)) return "no";
      if (hasAttachmentCondition(condition)) return "it has no attachment";
      return `${label} is false`;
    case "exists":
      return `${label} exists`;
    case "not_exists":
      return `${label} is missing`;
    case "contains":
      return `${label} contains ${rightText(condition.right)}`;
    case "not_contains":
      return `${label} does not contain ${rightText(condition.right)}`;
    case "starts_with":
      return `${label} starts with ${rightText(condition.right)}`;
    case "ends_with":
      return `${label} ends with ${rightText(condition.right)}`;
    case "matches_domain":
      return `${label} is from the domain ${rightText(condition.right)}`;
    case "eq":
      return `${label} equals ${rightText(condition.right)}`;
    case "neq":
      return `${label} is not ${rightText(condition.right)}`;
    case "gt":
      return `${label} is greater than ${rightText(condition.right)}`;
    case "gte":
      return `${label} is at least ${rightText(condition.right)}`;
    case "lt":
      return `${label} is less than ${rightText(condition.right)}`;
    case "lte":
      return `${label} is at most ${rightText(condition.right)}`;
    case "in":
      return `${label} is one of ${rightText(condition.right)}`;
    default:
      return `${label} ${condition.op}`;
  }
}

function joinConditions(conditions: Condition[], conjunction: string): string {
  const parts = conditions.map(describeCondition);
  if (parts.length === 0) return "";
  if (parts.length === 1) return parts[0];
  return `${parts.slice(0, -1).join(", ")} ${conjunction} ${parts[parts.length - 1]}`;
}

function describeFilter(input: JsonObject): string {
  const all = Array.isArray(input.all) ? (input.all as unknown as Condition[]) : [];
  const any = Array.isArray(input.any) ? (input.any as unknown as Condition[]) : [];

  const phrases: string[] = [];
  if (all.length > 0) phrases.push(joinConditions(all, "and"));
  if (any.length > 0) phrases.push(`either ${joinConditions(any, "or")}`);

  return phrases.length > 0
    ? `only continue if ${phrases.join(" and ")}`
    : "only continue";
}

function stringField(input: JsonObject, key: string): string | null {
  const value = input[key];
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function describeStep(
  step: WorkflowStep,
  registry: WorkflowRegistry,
): string {
  let text: string;

  switch (step.type) {
    case "filter":
      text = describeFilter(step.input);
      break;
    case "ai.classify": {
      const question = stringField(step.input, "question");
      text = question
        ? `AI classifies: '${question.replace(/'/g, "\\'")}'`
        : "AI classifies the text";
      break;
    }
    case "ai.extract": {
      const fields = Array.isArray(step.input.fields)
        ? (step.input.fields as Json[])
            .map((field) =>
              field && typeof field === "object" && !Array.isArray(field)
                ? (field as JsonObject).name
                : null,
            )
            .filter((name): name is string => typeof name === "string")
        : [];
      text =
        fields.length > 0
          ? `AI extracts ${fields.join(", ")}`
          : "AI extracts fields";
      break;
    }
    case "ai.summarize":
      text = "AI summarizes the text";
      break;
    case "format":
      text = "format text";
      break;
    default: {
      try {
        text = registry.getAction(step.type).title;
      } catch {
        text = step.type;
      }
    }
  }

  if (step.when && step.when.length > 0) {
    text = `${text} (only if ${joinConditions(step.when, "and")})`;
  }
  return text;
}

/**
 * Render a workflow as one line, e.g.
 * `When new email arrives → AI classifies: 'Is this from a recruiter?' → only continue if yes → Star an email`.
 */
export function describeWorkflow(
  workflow: Workflow,
  registry: WorkflowRegistry,
): string {
  let triggerTitle: string;
  try {
    triggerTitle = registry.getTrigger(workflow.trigger.type).title;
  } catch {
    triggerTitle = workflow.trigger.type;
  }

  const parts = [
    `When ${lowerFirst(triggerTitle)}`,
    ...workflow.steps.map((step) => describeStep(step, registry)),
  ];
  return parts.join(" → ");
}
