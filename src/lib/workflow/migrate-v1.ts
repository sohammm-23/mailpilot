/**
 * Deterministic v1 → v2 migration.
 *
 * v1 rules are `{ trigger, conditions: { all, any? }, actions }`. Most
 * conditions map cleanly onto the `gmail.new_email` trigger config, the rest
 * become one `filter` step, and semantic questions become `ai.classify` +
 * `is_true` filters. Actions map one-to-one, except `create_calendar_event`
 * which expands into `ai.extract` + `calendar.create_event`.
 *
 * `telegram_notify` and `followup_reminder` have no v2 equivalent yet, so they
 * are dropped and reported through the optional `warnings` array.
 */
import {
  parseRule,
  type Action,
  type Condition as V1Condition,
} from "@/lib/engine/rule-schema";
import type {
  Condition,
  FieldSpec,
  Json,
  JsonObject,
  Workflow,
  WorkflowStep,
} from "@/lib/workflow/types";

const AI_EXTRACT_TEXT = "{{trigger.subject}}\n{{trigger.body}}";

const CALENDAR_EXTRACT_FIELDS: FieldSpec[] = [
  {
    name: "title",
    type: "string",
    description: "Event title or short summary",
    required: true,
  },
  {
    name: "start",
    type: "datetime",
    description: "Event start as an ISO 8601 date-time",
    required: true,
  },
  {
    name: "end",
    type: "datetime",
    description: "Event end as an ISO 8601 date-time",
  },
  {
    name: "location",
    type: "string",
    description: "Event location, or an empty string",
  },
];

type ConfigDraft = {
  from?: string;
  subjectContains?: string;
  label?: string;
  hasAttachment?: boolean;
};

function applyConfigCondition(
  config: ConfigDraft,
  condition: V1Condition,
): Condition | null {
  switch (condition.type) {
    case "from_contains":
    case "from_domain":
      if (config.from === undefined) {
        config.from = condition.value;
        return null;
      }
      return {
        left: "{{trigger.fromAddress}}",
        op: "contains",
        right: condition.value,
      };
    case "subject_contains":
      if (config.subjectContains === undefined) {
        config.subjectContains = condition.value;
        return null;
      }
      return {
        left: "{{trigger.subject}}",
        op: "contains",
        right: condition.value,
      };
    case "has_attachment":
      config.hasAttachment = true;
      return null;
    case "has_label":
      if (config.label === undefined) {
        config.label = condition.label;
        return null;
      }
      return {
        left: "{{trigger.labels}}",
        op: "contains",
        right: condition.label,
      };
    default:
      return null;
  }
}

function deterministicFilter(condition: V1Condition): Condition | null {
  switch (condition.type) {
    case "to_contains":
      return {
        left: "{{trigger.to}}",
        op: "contains",
        right: condition.value ?? "",
      };
    case "body_contains":
      return {
        left: "{{trigger.body}}",
        op: "contains",
        right: condition.value ?? "",
      };
    default:
      return null;
  }
}

function actionToSteps(
  action: Action,
  push: (step: Omit<WorkflowStep, "id">) => string,
  warnings: string[],
): void {
  switch (action.type) {
    case "star":
      push({
        type: "gmail.star",
        input: { gmailId: "{{trigger.gmailId}}" },
      });
      return;
    case "unstar":
      push({
        type: "gmail.unstar",
        input: { gmailId: "{{trigger.gmailId}}" },
      });
      return;
    case "archive":
      push({
        type: "gmail.archive",
        input: { gmailId: "{{trigger.gmailId}}" },
      });
      return;
    case "mark_read":
      push({
        type: "gmail.mark_read",
        input: { gmailId: "{{trigger.gmailId}}" },
      });
      return;
    case "add_label":
      push({
        type: "gmail.add_label",
        input: { gmailId: "{{trigger.gmailId}}", label: action.label },
      });
      return;
    case "create_calendar_event": {
      const extractId = push({
        type: "ai.extract",
        input: {
          fields: CALENDAR_EXTRACT_FIELDS as unknown as Json,
          text: AI_EXTRACT_TEXT,
        },
      });
      push({
        type: "calendar.create_event",
        input: {
          title: `{{${extractId}.title}}`,
          start: `{{${extractId}.start}}`,
          end: `{{${extractId}.end}}`,
          location: `{{${extractId}.location}}`,
        },
      });
      return;
    }
    case "telegram_notify":
      warnings.push(
        "dropped Telegram notification: the Telegram integration is not available yet",
      );
      return;
    case "followup_reminder":
      warnings.push(
        `dropped follow-up reminder (${action.days} days): follow-ups are not available yet`,
      );
      return;
  }
}

/**
 * Convert one v1 rule into a v2 workflow. Throws a `ZodError` when `input` is
 * not a valid v1 rule. Warnings are appended to `warnings` when provided.
 */
export function migrateV1Rule(
  input: unknown,
  warnings: string[] = [],
): Workflow {
  const rule = parseRule(input);

  const config: ConfigDraft = {};
  const allFilter: Condition[] = [];
  const anyFilter: Condition[] = [];
  const allSemanticQuestions: string[] = [];
  const anySemanticQuestions: string[] = [];

  for (const condition of rule.conditions.all) {
    switch (condition.type) {
      case "from_contains":
      case "from_domain":
      case "subject_contains":
      case "has_attachment":
      case "has_label": {
        const remaining = applyConfigCondition(config, condition);
        if (remaining) allFilter.push(remaining);
        break;
      }
      case "semantic":
        allSemanticQuestions.push(condition.question);
        break;
      default: {
        const mapped = deterministicFilter(condition);
        if (mapped) allFilter.push(mapped);
        break;
      }
    }
  }

  for (const condition of rule.conditions.any ?? []) {
    if (condition.type === "semantic") {
      anySemanticQuestions.push(condition.question);
      continue;
    }
    // A deterministic `any` condition must stay a filter: folding it into the
    // trigger config would turn "at least one" into "always".
    const mapped = deterministicFilter(condition);
    if (mapped) anyFilter.push(mapped);
    else if (condition.type === "has_attachment") {
      anyFilter.push({
        left: "{{trigger.hasAttachment}}",
        op: "is_true",
      });
    } else if (condition.type === "has_label") {
      anyFilter.push({
        left: "{{trigger.labels}}",
        op: "contains",
        right: condition.label,
      });
    } else if (condition.type === "subject_contains") {
      anyFilter.push({
        left: "{{trigger.subject}}",
        op: "contains",
        right: condition.value,
      });
    } else if (
      condition.type === "from_contains" ||
      condition.type === "from_domain"
    ) {
      anyFilter.push({
        left: "{{trigger.fromAddress}}",
        op: "contains",
        right: condition.value,
      });
    }
  }

  const steps: WorkflowStep[] = [];
  const push = (step: Omit<WorkflowStep, "id">): string => {
    const id = `s${steps.length + 1}`;
    steps.push({ id, ...step });
    return id;
  };

  for (const question of allSemanticQuestions) {
    const id = push({
      type: "ai.classify",
      input: { text: AI_EXTRACT_TEXT, question },
    });
    allFilter.push({ left: `{{${id}.answer}}`, op: "is_true" });
  }
  for (const question of anySemanticQuestions) {
    const id = push({
      type: "ai.classify",
      input: { text: AI_EXTRACT_TEXT, question },
    });
    anyFilter.push({ left: `{{${id}.answer}}`, op: "is_true" });
  }

  if (allFilter.length > 0 || anyFilter.length > 0) {
    const input: JsonObject = {};
    if (allFilter.length > 0) input.all = allFilter as unknown as Json;
    if (anyFilter.length > 0) input.any = anyFilter as unknown as Json;
    push({ type: "filter", input });
  }

  for (const action of rule.actions) {
    actionToSteps(action, push, warnings);
  }

  if (steps.length === 0) {
    warnings.push(
      "no supported actions: the migrated workflow has no steps and cannot be saved",
    );
  }

  const triggerConfig: JsonObject = {};
  if (config.from !== undefined) triggerConfig.from = config.from;
  if (config.subjectContains !== undefined) {
    triggerConfig.subjectContains = config.subjectContains;
  }
  if (config.label !== undefined) triggerConfig.label = config.label;
  if (config.hasAttachment !== undefined) {
    triggerConfig.hasAttachment = config.hasAttachment;
  }

  return {
    version: 2,
    trigger: { type: "gmail.new_email", config: triggerConfig },
    steps,
  };
}
