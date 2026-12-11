import type { Action, CompiledRule, Condition } from "@/lib/engine/rule-schema";

function quote(value: string): string {
  return JSON.stringify(value);
}

function quoteQuestion(question: string): string {
  return `'${question.replace(/'/g, "\\'")}'`;
}

function assertNever(value: never): never {
  throw new Error(`Unhandled rule variant: ${JSON.stringify(value)}`);
}

/** Plain-English phrase for a single condition, e.g. `from a domain ending in acme.com`. */
export function describeCondition(condition: Condition): string {
  switch (condition.type) {
    case "from_contains":
      return `from a sender whose address contains ${quote(condition.value)}`;
    case "from_domain":
      return `from a domain ending in ${condition.value}`;
    case "subject_contains":
      return `with ${quote(condition.value)} in the subject`;
    case "body_contains":
      return `mentioning ${quote(condition.value)}`;
    case "to_contains":
      return `to an address containing ${quote(condition.value)}`;
    case "has_attachment":
      return "with an attachment";
    case "has_label":
      return `with the label ${quote(condition.label)}`;
    case "semantic":
      return `it is about: ${quoteQuestion(condition.question)}`;
    default:
      return assertNever(condition);
  }
}

/** Plain-English phrase for a single action, e.g. `star it`. */
export function describeAction(action: Action): string {
  switch (action.type) {
    case "star":
      return "star it";
    case "unstar":
      return "unstar it";
    case "add_label":
      return `add the label ${quote(action.label)}`;
    case "archive":
      return "archive it";
    case "mark_read":
      return "mark it as read";
    case "create_calendar_event":
      return "add it to my calendar";
    case "telegram_notify":
      return action.template === "full"
        ? "send me the full email on Telegram"
        : "notify me on Telegram";
    case "followup_reminder":
      return `remind me in ${action.days} ${action.days === 1 ? "day" : "days"}`;
    default:
      return assertNever(action);
  }
}

function joinWithAnd(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** Deterministic, dependency-free rendering of a compiled rule. */
export function describeRule(rule: CompiledRule): string {
  const all = rule.conditions.all.map(describeCondition);
  const any = (rule.conditions.any ?? []).map(describeCondition);

  const allPhrase = joinWithAnd(all);
  const anyPhrase = any.join(" or ");

  let conditionsPhrase = "";
  if (allPhrase && anyPhrase) {
    conditionsPhrase = `${allPhrase} and either ${anyPhrase}`;
  } else if (allPhrase) {
    conditionsPhrase = allPhrase;
  } else if (anyPhrase) {
    conditionsPhrase = `either ${anyPhrase}`;
  }

  const actionsPhrase = joinWithAnd(rule.actions.map(describeAction));
  const opening = conditionsPhrase
    ? `When a new email arrives ${conditionsPhrase}`
    : "When a new email arrives";

  return `${opening}, then ${actionsPhrase}.`;
}
