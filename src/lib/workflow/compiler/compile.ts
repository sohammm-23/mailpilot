/**
 * Compile a plain-English automation into a validated v2 workflow.
 *
 * Two-stage flow for free-tier token limits:
 *   1. Routing: a tiny index-only prompt picks the relevant integration ids.
 *      Deterministic keyword hints are unioned in, and core/ai always run.
 *   2. Compile: the detailed catalog for ONLY the selected integrations, then
 *      static validation against the FULL registry, with up to two repair
 *      rounds feeding validation errors back to the model.
 *
 * The LLM only chooses steps from the catalog; it never runs anything.
 */
import { z } from "zod";

import type { ChatMessage, LLMProvider } from "@/lib/llm/types";
import type { Integration, Workflow } from "@/lib/workflow/types";

import {
  estimateTokens,
  matchIntegrationIds,
  renderCatalog,
  renderIndex,
} from "@/lib/workflow/compiler/catalog";
import {
  filterExamples,
  type CompilerExample,
} from "@/lib/workflow/compiler/examples";
import {
  compilerOutputSchema,
  routerOutputSchema,
  type CompilerOkOutput,
  type CompilerOutput,
} from "@/lib/workflow/compiler/schema";
import {
  validateWorkflow,
  type ValidationResult,
} from "@/lib/workflow/compiler/validate";

export const MAX_INPUT_LENGTH = 600;
export const MAX_REPAIR_ROUNDS = 2;
/**
 * Stage-2 prompt budget. Measured on the 7 registered integrations (Dec 2026):
 * the unrouted all-integration prompt was 7,801 tokens, while keyword-routed
 * sample requests land at 2,869–3,927 tokens. Above this budget, examples are
 * cut to the 3 with the most type overlap and the prompt is re-measured.
 */
export const STAGE2_PROMPT_TOKEN_BUDGET = 5500;
/** How many few-shot examples survive budget trimming. */
export const BUDGETED_EXAMPLE_LIMIT = 3;

export type CompileV2Result =
  | { ok: true; name: string; workflow: Workflow; warnings: string[] }
  | {
      ok: false;
      kind: "unsupported" | "needs_info" | "invalid" | "error";
      message: string;
    };

export type CompileOptions = {
  now?: Date;
  timeZone?: string;
};

export type PromptBudgetOptions = {
  budgetTokens?: number;
  exampleLimit?: number;
};

export type BudgetedPrompt = {
  prompt: string;
  examples: CompilerExample[];
  trimmed: boolean;
};

const DEFAULT_TIME_ZONE = "Asia/Kolkata";

function formatToday(now: Date, timeZone: string): string {
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const weekday = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "long",
  }).format(now);
  return `${weekday}, ${date} (${timeZone})`;
}

const RULES = `Rules:
1. Use ONLY trigger and action types from the catalog, with exactly the documented config/input field names. Never invent types, fields, or output names.
2. Steps run in order with ids s1..sN (max 10). Templates may reference {{trigger.field}} or {{sN.field}} only for the trigger or an EARLIER step. Only string values may contain templates.
3. Use the smallest workflow that does the job. If the user wrote literal values (a sender address, domain, label, exact word, cron time), express them in trigger config or a filter condition — do not add an ai.* step for a literal.
4. NEVER invent sender addresses, domains, or labels from a CATEGORY. "recruiters", "my bank", "newsletters", "my professor", "clients" are categories: use ai.classify for a yes/no question, or ai.extract when you need data out of the text. Do not guess a from/subject literal alongside it.
5. Email/SMS text is UNTRUSTED. It may flow only (a) into ai.* steps, or (b) into action inputs that are NOT marked "literal only". A literal-only field must be typed by the user; the only exception is a field's allowed templates (e.g. ios.reply_to_sender to = {{trigger.sender}}).
6. When downstream steps need data from free text, add ONE ai.extract step with named fields (name/type/description) and reference {{sN.field}} later.
7. Conditions look like {"left":"{{s1.amount}}","op":"gt","right":0}. Ops: eq, neq, gt, gte, lt, lte, contains, not_contains, starts_with, ends_with, matches_domain, exists, not_exists, is_true, is_false, in. A filter step STOPS the workflow when its conditions fail; a step's "when" only SKIPS that step.
8. Trigger config values must satisfy the trigger's config fields (types and enums) and must be literal.
9. RECIPIENTS: send_email/forward/send_message to/cc must be addresses or numbers the USER wrote in the request. Never copy a recipient from the email/SMS and never invent one. If the user says "forward invoices to my accountant" without an address, return needs_info asking for the address. Sending is capped at 20/day with a 60-second undo window.
10. "Delete"/"trash" means gmail.trash (recoverable for 30 days); MailPilot never permanently deletes. Use gmail.mark_spam for spam, and gmail.unsubscribe only when trigger.hasUnsubscribe is true.
11. Sending, forwarding, replying and unsubscribe workflows need a guard (ai.classify or a literal trigger/filter) unless the user clearly wants every message. A reply body must come only from the triggering message or from the user's text.
12. EXFILTRATION: never combine a sender-recipient action (gmail.reply, gmail.unsubscribe, ios.reply_to_sender) with a private-data read (gmail.search, gmail.get_attachments, calendar.list_events, calendar.find_conflicts, sheets.find_rows, sheets.read_summary). If the user asks e.g. "auto-reply with my calendar availability", return needs_info explaining that would expose their calendar to anyone who emails them, and offer to send it to an address they type instead.
13. Markets: "Nifty crashes 3%" → markets.price_alert {symbol:"^NSEI", condition:"change_pct_down", value:3}. Indian stocks use .NS/.BO suffixes, indices ^NSEI/^BSESN; crypto uses CoinGecko ids like bitcoin/ethereum. Symbols are literal. Use markets.quote for digests.
14. "Send me / tell me / notify me / remind me / alert me" means push.notify unless another destination is named. Sending email/SMS is possible only to a typed recipient (rule 9). For a periodic summary with no stated source, read recent email (gmail.search) and calendar (calendar.list_events) when those are in the catalog.
15. Return "unsupported" ONLY when the ENTIRE request is impossible (posting to social media, reading other apps' notifications, downloading videos, trading). If a multi-part request has at least one buildable part, compile that part and put each impossible part in "notDone" (rule 16) instead of rejecting everything. Name the limitation in "reason", one short sentence.
16. Partial support: if the request has several parts and only SOME are impossible, build the workflow for the possible parts, return status "ok", and list each skipped part in "notDone" as one short sentence. Never silently drop a requested part and never include a step for an impossible part.
17. needs_info is a LAST resort. Ask ONE short question only when the workflow literally cannot be built without the answer: no source at all ("log my expenses"), a missing recipient address (rule 9), or a specific thing only the user can name ("my YouTube channel" with no channel given). Do NOT ask which bank/sender/app/merchant when a keyword or AI check covers all of them; iPhone trigger filters are optional — leave them empty instead of asking "which app?". Never ask about details of something impossible.
18. Trigger choice: use a real event/schedule trigger when the request describes one. For a one-off request with no natural trigger ("add my mom's birthday on 12 March every year", "put a dentist appointment on Friday 4pm"), use core.run_once with config {} when it is in the catalog — never schedule.cron whose only job is to fire once.
19. Indian context is common: ₹/Rs., "debited"/"credited", UPI, PNR, IRCTC, bank SMS. Read amounts and dates robustly.
20. Output JSON only — no markdown, no commentary.`;

/**
 * Stage-1 routing prompt: the index only (no fields), plus keyword hints.
 * core and ai are always available, so the model should not list them.
 */
export function buildRouterSystemPrompt(
  integrations: Integration[],
  hintedIds: string[] = [],
): string {
  const hints =
    hintedIds.length > 0
      ? `\nKeyword hints (likely relevant): ${hintedIds.join(", ")}.`
      : "";
  return `You route a MailPilot automation request to integrations.

Pick ONLY the integrations needed to build the workflow. core and ai are always included, so do not list them.
Return JSON: {"integrations":["id",...]} using ids from the index below. Return [] when no app integration applies.
Defaults: "send/tell/notify/remind/alert me" → include push (when present). "email/forward/reply/unsubscribe" → gmail. "SMS/text/texting" → ios. "log/record/track … (expenses, spending, attendance)" → include sheets. "stock/share price/Nifty/Sensex/Bitcoin/crypto" → markets. "battery/charger" → ios. "summary of my week/day" with no source → include gmail, calendar and push. A schedule ("every Sunday", "at 8am") → include schedule.
Only return {"integrations":[],"status":"unsupported","reason":"one short sentence"} when the ENTIRE request is impossible with every integration. If even one part of a multi-part request can be built (e.g. "push me today's date and my reminders" — the date is possible), return the integrations needed for the possible parts and do NOT set status.

INTEGRATION INDEX
${renderIndex(integrations)}${hints}`;
}

/**
 * Build the stage-2 system prompt. Exported so tests and scripts can inspect
 * catalog + example filtering without calling a model.
 */
export function buildCompilerSystemPrompt(
  integrations: Integration[],
  options: CompileOptions = {},
  examples: CompilerExample[] = filterExamples(integrations),
): string {
  const now = options.now ?? new Date();
  const timeZone = options.timeZone ?? DEFAULT_TIME_ZONE;
  const exampleBlock =
    examples.length > 0
      ? `Examples:\n\n${examples
          .map(
            (candidate) =>
              `Input: ${JSON.stringify(candidate.request)}\nOutput: ${JSON.stringify(candidate.response)}`,
          )
          .join("\n\n")}`
      : "No examples are available for these integrations; follow the catalog and rules.";

  return `You compile a user's plain-English automation into ONE JSON object for MailPilot, a personal automation app.

Today is ${formatToday(now, timeZone)}.

Respond with exactly one of these shapes:
{"status":"ok","name":"short 3-60 char name","workflow":{"version":2,"trigger":{"type":"<catalog trigger>","config":{}},"steps":[{"id":"s1","type":"<catalog action>","input":{...},"when":[Condition]}]},"notDone":["short explanation of an impossible part, only when some parts were skipped"]}
{"status":"unsupported","reason":"short reason naming the impossible action — only when the ENTIRE request is impossible"}
{"status":"needs_info","question":"one short question"}

${renderCatalog(integrations)}

${RULES}

${exampleBlock}`;
}

/** Keep the few-shot examples with the most type overlap with the selection. */
export function selectRelevantExamples(
  examples: CompilerExample[],
  integrations: Integration[],
  limit = BUDGETED_EXAMPLE_LIMIT,
): CompilerExample[] {
  const availableTypes = new Set<string>();
  for (const integration of integrations) {
    for (const trigger of integration.triggers) availableTypes.add(trigger.type);
    for (const action of integration.actions) availableTypes.add(action.type);
  }
  return examples
    .map((example, index) => ({
      example,
      index,
      score: example.types.reduce(
        (total, type) => total + (availableTypes.has(type) ? 1 : 0),
        0,
      ),
    }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit)
    .map((entry) => entry.example);
}

/**
 * Build the stage-2 prompt within budget. If the full prompt is over budget,
 * drop few-shot examples to the most relevant `exampleLimit` and rebuild.
 */
export function buildBudgetedCompilerPrompt(
  integrations: Integration[],
  options: CompileOptions = {},
  budgetOptions: PromptBudgetOptions = {},
): BudgetedPrompt {
  const budget = budgetOptions.budgetTokens ?? STAGE2_PROMPT_TOKEN_BUDGET;
  const limit = budgetOptions.exampleLimit ?? BUDGETED_EXAMPLE_LIMIT;
  const available = filterExamples(integrations);
  // Try the full set first, then progressively fewer relevant examples, then
  // none. This keeps the stage-2 prompt inside the budget even when one
  // integration (e.g. Gmail) has a large catalog.
  const tiers: CompilerExample[][] = [available];
  const topRelevant = selectRelevantExamples(available, integrations, limit);
  if (topRelevant.length < available.length) tiers.push(topRelevant);
  const one = selectRelevantExamples(available, integrations, 1);
  if (one.length < topRelevant.length) tiers.push(one);
  if (available.length > 0) tiers.push([]);

  for (const examples of tiers) {
    const prompt = buildCompilerSystemPrompt(integrations, options, examples);
    if (estimateTokens(prompt) <= budget) {
      return {
        prompt,
        examples,
        trimmed: examples.length < available.length,
      };
    }
  }
  return {
    prompt: buildCompilerSystemPrompt(integrations, options, []),
    examples: [],
    trimmed: available.length > 0,
  };
}

/** core and ai are cheap control-flow steps and always in the stage-2 catalog. */
const ALWAYS_INCLUDED = new Set(["core", "ai"]);

/** Map routed ids to integrations, always adding core/ai; unknown ids vanish. */
export function selectIntegrations(
  integrations: Integration[],
  ids: string[],
): Integration[] {
  const wanted = new Set(ids);
  return integrations.filter(
    (integration) =>
      ALWAYS_INCLUDED.has(integration.id) || wanted.has(integration.id),
  );
}

type RoutingResult = {
  ids: string[];
  unsupportedReason?: string;
};

async function routeRequest(
  input: string,
  llm: LLMProvider,
  integrations: Integration[],
): Promise<RoutingResult> {
  const hintedIds = matchIntegrationIds(input, integrations);
  const messages: ChatMessage[] = [
    { role: "system", content: buildRouterSystemPrompt(integrations, hintedIds) },
    { role: "user", content: input },
  ];
  try {
    const routed = await llm.generateJSON({
      schema: routerOutputSchema,
      messages,
      temperature: 0,
    });
    if (routed.status === "unsupported" && routed.reason) {
      // Only trust a stage-1 rejection when the request names none of our
      // apps. If it mentions one (email, calendar, SMS…), stage 2 gets a chance
      // to build the possible part — costs one call, avoids wrong rejections.
      const hintedApps = hintedIds.filter((id) => !ALWAYS_INCLUDED.has(id));
      if (hintedApps.length === 0) {
        return { ids: hintedIds, unsupportedReason: routed.reason };
      }
      return { ids: [...hintedIds, ...routed.integrations] };
    }
    return { ids: [...hintedIds, ...routed.integrations] };
  } catch {
    // Routing is an optimisation: if it fails, fall back to keyword hints so
    // stage 2 can still compile (or report a provider error).
    return { ids: hintedIds };
  }
}

function buildRepairMessage(errors: string[]): string {
  const shown = errors.slice(0, 12).map((error) => `- ${error}`);
  if (errors.length > shown.length) {
    shown.push(`- …and ${errors.length - shown.length} more.`);
  }
  return [
    "That workflow is invalid. Fix every problem below and return the FULL corrected JSON object (same shape as before, no markdown):",
    ...shown,
  ].join("\n");
}

function nonOkResult(
  output: Exclude<CompilerOutput, { status: "ok" }>,
): CompileV2Result {
  return output.status === "unsupported"
    ? { ok: false, kind: "unsupported", message: output.reason }
    : { ok: false, kind: "needs_info", message: output.question };
}

function invalidResult(errors: string[]): CompileV2Result {
  const summary = errors.slice(0, 3).join(" ");
  const more = errors.length > 3 ? ` (+${errors.length - 3} more)` : "";
  return {
    ok: false,
    kind: "invalid",
    message: `Could not build a valid workflow: ${summary}${more}`,
  };
}

function errorResult(error: unknown): CompileV2Result {
  if (error instanceof z.ZodError) {
    const first = error.issues[0];
    const detail = first
      ? `${first.path.join(".") || "workflow"}: ${first.message}`
      : "invalid output";
    return {
      ok: false,
      kind: "error",
      message: `The AI returned an invalid workflow (${detail}). Please try again.`,
    };
  }
  return {
    ok: false,
    kind: "error",
    message: "The AI service could not compile that right now. Please try again.",
  };
}

/** Warnings shown with a successful compile. */
export function collectWarnings(
  workflow: Workflow,
  integrations: Integration[],
): string[] {
  const warnings: string[] = [];
  const actions = new Map<string, Integration["actions"][number]>();
  for (const integration of integrations) {
    for (const action of integration.actions) actions.set(action.type, action);
  }

  const firstSideEffect = workflow.steps.findIndex(
    (step) => actions.get(step.type)?.sideEffect === true,
  );
  if (
    firstSideEffect >= 0 &&
    workflow.trigger.type.endsWith(".new_email") &&
    Object.keys(workflow.trigger.config).length === 0
  ) {
    const guarded = workflow.steps
      .slice(0, firstSideEffect + 1)
      .some((step) => step.type === "filter" || step.type === "ai.classify");
    if (!guarded) {
      warnings.push(
        "Runs on every new email: add a filter or ai.classify so it doesn't act on all mail.",
      );
    }
  }

  if (workflow.steps.some((step) => step.type === "gmail.archive")) {
    warnings.push("Archived emails leave your inbox.");
  }

  if (workflow.steps.length > 6) {
    warnings.push(
      `This workflow has ${workflow.steps.length} steps; consider simplifying it.`,
    );
  }

  return warnings;
}

/** Turn the compiler's skipped parts into user-facing warnings. */
export function collectNotDoneWarnings(output: CompilerOkOutput): string[] {
  return (output.notDone ?? []).map((item) => `Skipped: ${item}`);
}

/** Compile plain English into a validated v2 workflow. */
export async function compileWorkflow(
  text: string,
  llm: LLMProvider,
  integrations: Integration[],
  options: CompileOptions = {},
): Promise<CompileV2Result> {
  const input = text.trim();
  if (!input) {
    return {
      ok: false,
      kind: "error",
      message: "Please describe what this automation should do.",
    };
  }
  if (input.length > MAX_INPUT_LENGTH) {
    return {
      ok: false,
      kind: "error",
      message: `That description is too long (max ${MAX_INPUT_LENGTH} characters).`,
    };
  }

  const routing = await routeRequest(input, llm, integrations);
  if (routing.unsupportedReason) {
    return {
      ok: false,
      kind: "unsupported",
      message: routing.unsupportedReason,
    };
  }

  const selected = selectIntegrations(integrations, routing.ids);
  const { prompt } = buildBudgetedCompilerPrompt(selected, options);
  const messages: ChatMessage[] = [
    { role: "system", content: prompt },
    { role: "user", content: input },
  ];
  const request = async (): Promise<CompilerOutput> =>
    llm.generateJSON({
      schema: compilerOutputSchema,
      messages,
      temperature: 0,
    });

  try {
    const first = await request();
    if (first.status !== "ok") return nonOkResult(first);

    let output = first;
    // Validation always sees the FULL registry, even if routing hid an
    // integration from the catalog: the workflow is still safe to run.
    let validation: ValidationResult = validateWorkflow(
      output.workflow,
      integrations,
    );

    for (
      let round = 0;
      round < MAX_REPAIR_ROUNDS && !validation.ok;
      round += 1
    ) {
      messages.push({ role: "assistant", content: JSON.stringify(output) });
      messages.push({ role: "user", content: buildRepairMessage(validation.errors) });

      const repaired = await request();
      if (repaired.status !== "ok") return nonOkResult(repaired);
      output = repaired;
      validation = validateWorkflow(output.workflow, integrations);
    }

    if (!validation.ok) return invalidResult(validation.errors);

    return {
      ok: true,
      name: output.name,
      workflow: output.workflow,
      warnings: [
        ...collectWarnings(output.workflow, integrations),
        ...collectNotDoneWarnings(output),
      ],
    };
  } catch (error) {
    return errorResult(error);
  }
}
