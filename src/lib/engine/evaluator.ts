import type { EmailFacts } from "@/lib/email/types";
import type { CompiledRule, Condition } from "@/lib/engine/rule-schema";

/**
 * Answers several yes/no questions about ONE email. The engine batches every
 * unresolved semantic question for an email into a single call, so production
 * code uses `createSemanticAnswerer(llm)` from `./semantic`.
 */
export type SemanticAnswerer = (
  email: EmailFacts,
  questions: string[],
) => Promise<Record<string, boolean>>;

export type RuleEvaluation = {
  ruleId: string;
  matched: boolean;
  reasons: string[];
};

type Answers = Record<string, boolean> | null;
type Status = "yes" | "no" | "pending";

type ConditionOutcome = {
  status: Status;
  reason: string;
  question?: string;
};

type Analysis = {
  /** False only when deterministic checks (or provided answers) rule the email out. */
  possible: boolean;
  /** True when all constraints are satisfied with the information available. */
  satisfied: boolean;
  /** Semantic questions that still need answers (empty when `possible` is false). */
  pending: string[];
  all: ConditionOutcome[];
  any: ConditionOutcome[];
};

function quote(value: string): string {
  return JSON.stringify(value);
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

/** Best-effort bare address: prefer `fromAddress`, fall back to parsing `from`. */
function addressOf(email: EmailFacts): string {
  const bare = email.fromAddress.trim().toLowerCase();
  const candidate = bare.includes("@") ? bare : email.from.toLowerCase();
  const match = candidate.match(/[^\s<>@]+@[^\s<>@]+/);
  return match ? match[0] : bare;
}

function domainOf(email: EmailFacts): string {
  const address = addressOf(email);
  const at = address.lastIndexOf("@");
  return at === -1 ? "" : address.slice(at + 1).replace(/\.+$/, "");
}

function normalizeDomain(value: string): string {
  let domain = value.trim().toLowerCase();
  domain = domain.replace(/^@+/, "");
  if (domain.includes("@")) {
    domain = domain.slice(domain.lastIndexOf("@") + 1);
  }
  return domain.replace(/\.+$/, "");
}

function outcome(status: Status, reason: string, question?: string): ConditionOutcome {
  return { status, reason, question };
}

function evaluateCondition(
  condition: Condition,
  email: EmailFacts,
  answers: Answers,
): ConditionOutcome {
  switch (condition.type) {
    case "from_contains": {
      const needle = condition.value.toLowerCase();
      const haystack = `${email.from} ${email.fromAddress}`.toLowerCase();
      const matched = haystack.includes(needle);
      return outcome(
        matched ? "yes" : "no",
        matched
          ? `sender contains ${quote(condition.value)}`
          : `sender does not contain ${quote(condition.value)}`,
      );
    }
    case "from_domain": {
      const wanted = normalizeDomain(condition.value);
      const domain = domainOf(email);
      const matched =
        wanted.length > 0 &&
        (domain === wanted || domain.endsWith(`.${wanted}`));
      return outcome(
        matched ? "yes" : "no",
        matched
          ? `from domain matches ${quote(condition.value)}`
          : `from domain does not match ${quote(condition.value)}`,
      );
    }
    case "subject_contains": {
      const matched = email.subject
        .toLowerCase()
        .includes(condition.value.toLowerCase());
      return outcome(
        matched ? "yes" : "no",
        matched
          ? `subject contains ${quote(condition.value)}`
          : `subject does not contain ${quote(condition.value)}`,
      );
    }
    case "body_contains": {
      const matched = email.bodyText
        .toLowerCase()
        .includes(condition.value.toLowerCase());
      return outcome(
        matched ? "yes" : "no",
        matched
          ? `body contains ${quote(condition.value)}`
          : `body does not contain ${quote(condition.value)}`,
      );
    }
    case "to_contains": {
      const matched = email.to
        .toLowerCase()
        .includes(condition.value.toLowerCase());
      return outcome(
        matched ? "yes" : "no",
        matched
          ? `recipient contains ${quote(condition.value)}`
          : `recipient does not contain ${quote(condition.value)}`,
      );
    }
    case "has_attachment": {
      return outcome(
        email.hasAttachment ? "yes" : "no",
        email.hasAttachment
          ? "message has an attachment"
          : "message has no attachment",
      );
    }
    case "has_label": {
      const wanted = condition.label.toLowerCase();
      const matched = email.labelIds.some(
        (label) => label.toLowerCase() === wanted,
      );
      return outcome(
        matched ? "yes" : "no",
        matched
          ? `label ${quote(condition.label)} is present`
          : `label ${quote(condition.label)} is not present`,
      );
    }
    case "semantic": {
      if (answers === null) {
        return outcome(
          "pending",
          `AI: not asked yet ${quote(condition.question)}`,
          condition.question,
        );
      }
      const matched = answers[condition.question] === true;
      return outcome(
        matched ? "yes" : "no",
        `AI: ${matched ? "yes" : "no"} to ${quote(condition.question)}`,
      );
    }
    default: {
      const exhaustive: never = condition;
      throw new Error(`Unhandled condition: ${JSON.stringify(exhaustive)}`);
    }
  }
}

function analyze(
  rule: CompiledRule,
  email: EmailFacts,
  answers: Answers,
): Analysis {
  const all = rule.conditions.all.map((condition) =>
    evaluateCondition(condition, email, answers),
  );
  const anyConditions = rule.conditions.any ?? [];
  const any = anyConditions.map((condition) =>
    evaluateCondition(condition, email, answers),
  );

  const allPossible = all.every((result) => result.status !== "no");
  const allSatisfied = all.every((result) => result.status === "yes");
  const anySatisfied =
    any.length === 0 || any.some((result) => result.status === "yes");
  const anyPossible =
    any.length === 0 ||
    anySatisfied ||
    any.some((result) => result.status === "pending");

  const possible = allPossible && anyPossible;
  const satisfied = possible && allSatisfied && anySatisfied;

  const pending = possible
    ? unique([
        ...all
          .filter((result) => result.status === "pending")
          .map((result) => result.question)
          .filter((question): question is string => question !== undefined),
        ...(anySatisfied
          ? []
          : any
              .filter((result) => result.status === "pending")
              .map((result) => result.question)
              .filter((question): question is string => question !== undefined)),
      ])
    : [];

  return { possible, satisfied, pending, all, any };
}

function reasonsFor(analysis: Analysis, matched: boolean): string[] {
  if (matched) {
    // Explain only the positive conditions that caused the match.
    return [...analysis.all, ...analysis.any]
      .filter((result) => result.status === "yes")
      .map((result) => result.reason);
  }

  // Explain the failing group: `all` if it blocked the rule, otherwise `any`.
  const failedAll = analysis.all.filter((result) => result.status === "no");
  const failed = failedAll.length > 0
    ? failedAll
    : analysis.any.filter((result) => result.status === "no");
  return failed.map((result) => result.reason);
}

/**
 * Run only the deterministic parts of a rule. `pass` means the rule is not
 * ruled out and could still match once `pendingSemantic` is answered.
 */
export function evaluateDeterministic(
  rule: CompiledRule,
  email: EmailFacts,
): { pass: boolean; pendingSemantic: string[] } {
  const analysis = analyze(rule, email, null);
  return { pass: analysis.possible, pendingSemantic: analysis.pending };
}

/**
 * Evaluate many rules against one email. Deterministic checks run first; all
 * unique semantic questions from surviving rules are answered in ONE `answer`
 * call (zero calls when no rule has unresolved semantics).
 */
export async function evaluateRules(
  rules: { id: string; rule: CompiledRule }[],
  email: EmailFacts,
  answer: SemanticAnswerer,
): Promise<RuleEvaluation[]> {
  const prepared = rules.map(({ id, rule }) => ({
    id,
    rule,
    analysis: analyze(rule, email, null),
  }));

  const questions = unique(prepared.flatMap((entry) => entry.analysis.pending));
  const answers =
    questions.length > 0 ? await answer(email, questions) : null;

  return prepared.map(({ id, rule, analysis }) => {
    const final =
      analysis.possible && answers !== null
        ? analyze(rule, email, answers)
        : analysis;
    return {
      ruleId: id,
      matched: final.satisfied,
      reasons: reasonsFor(final, final.satisfied),
    };
  });
}
