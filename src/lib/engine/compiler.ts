import { z } from "zod";

import { describeRule } from "@/lib/engine/describe";
import {
  compiledRuleSchema,
  type CompiledRule,
} from "@/lib/engine/rule-schema";
import type { ChatMessage, LLMProvider } from "@/lib/llm/types";

export const MAX_INPUT_LENGTH = 500;

export const SUPPORTED_ACTIONS_MESSAGE =
  "Supported actions are: star, unstar, add a label, archive, mark as read, " +
  "create a calendar event, send a Telegram notification, and set a follow-up reminder.";

export type CompileResult =
  | {
      ok: true;
      name: string;
      rule: CompiledRule;
      description: string;
      warnings: string[];
    }
  | { ok: false; error: string };

const compilerOkSchema = z.strictObject({
  status: z.literal("ok"),
  name: z.string().trim().min(1).max(80),
  rule: compiledRuleSchema,
});

const compilerUnsupportedSchema = z.strictObject({
  status: z.literal("unsupported"),
  reason: z.string().trim().min(1).max(500),
});

const compilerOutputSchema = z.discriminatedUnion("status", [
  compilerOkSchema,
  compilerUnsupportedSchema,
]);

function unsupportedResult(reason: string): CompileResult {
  const detail = reason.trim().replace(/\.+$/, "");
  return {
    ok: false,
    error: `MailPilot can't do that: ${detail}. ${SUPPORTED_ACTIONS_MESSAGE}`,
  };
}

const COMPILER_EXAMPLES = [
  {
    input: "Star emails from recruiters that are about interview invitations",
    output: {
      status: "ok",
      name: "Interview invitations",
      rule: {
        trigger: { type: "new_email" },
        conditions: {
          all: [
            {
              type: "semantic",
              question:
                "Is this email from a recruiter or employer about a job interview?",
            },
          ],
        },
        actions: [{ type: "star" }],
      },
    },
  },
  {
    input: "When Acme sends an invoice, label it Finance and archive it",
    output: {
      status: "ok",
      name: "Acme invoices",
      rule: {
        trigger: { type: "new_email" },
        conditions: {
          all: [
            { type: "from_domain", value: "acme.com" },
            { type: "subject_contains", value: "invoice" },
          ],
        },
        actions: [
          { type: "add_label", label: "Finance" },
          { type: "archive" },
        ],
      },
    },
  },
  {
    input: "Add meeting invites to my calendar and send me a Telegram summary",
    output: {
      status: "ok",
      name: "Calendar invites",
      rule: {
        trigger: { type: "new_email" },
        conditions: {
          all: [
            {
              type: "semantic",
              question: "Is this email a meeting or calendar invitation?",
            },
          ],
        },
        actions: [
          { type: "create_calendar_event" },
          { type: "telegram_notify", template: "summary" },
        ],
      },
    },
  },
  {
    input: "Mark newsletters from news@example.com as read",
    output: {
      status: "ok",
      name: "Read newsletters",
      rule: {
        trigger: { type: "new_email" },
        conditions: {
          all: [{ type: "from_contains", value: "news@example.com" }],
        },
        actions: [{ type: "mark_read" }],
      },
    },
  },
  {
    input:
      "When billing@vendor.com sends an email with an attachment, label it Bills and remind me in 7 days",
    output: {
      status: "ok",
      name: "Vendor bills",
      rule: {
        trigger: { type: "new_email" },
        conditions: {
          all: [
            { type: "from_contains", value: "billing@vendor.com" },
            { type: "has_attachment" },
          ],
        },
        actions: [
          { type: "add_label", label: "Bills" },
          { type: "followup_reminder", days: 7 },
        ],
      },
    },
  },
  {
    input: "Star receipt emails from Stripe or PayPal and label them Receipts",
    output: {
      status: "ok",
      name: "Receipts",
      rule: {
        trigger: { type: "new_email" },
        conditions: {
          all: [{ type: "subject_contains", value: "receipt" }],
          any: [
            { type: "from_domain", value: "stripe.com" },
            { type: "from_domain", value: "paypal.com" },
          ],
        },
        actions: [
          { type: "star" },
          { type: "add_label", label: "Receipts" },
        ],
      },
    },
  },
  {
    input: "Star emails that need a reply",
    output: {
      status: "ok",
      name: "Needs a reply",
      rule: {
        trigger: { type: "new_email" },
        conditions: {
          all: [
            {
              type: "semantic",
              question: "Does this email need a reply from me?",
            },
          ],
        },
        actions: [{ type: "star" }],
      },
    },
  },
  {
    input: "Remove the star from newsletters",
    output: {
      status: "ok",
      name: "Unstar newsletters",
      rule: {
        trigger: { type: "new_email" },
        conditions: {
          all: [{ type: "subject_contains", value: "newsletter" }],
        },
        actions: [{ type: "unstar" }],
      },
    },
  },
  {
    input: "Forward invoices to my accountant",
    output: {
      status: "unsupported",
      reason: "forwarding emails is not supported",
    },
  },
  {
    input: "Delete promotional emails",
    output: {
      status: "unsupported",
      reason: "deleting emails is not supported",
    },
  },
  {
    input: "Send me a Telegram alert when my order ships",
    output: {
      status: "ok",
      name: "Shipping alerts",
      rule: {
        trigger: { type: "new_email" },
        conditions: {
          all: [
            {
              type: "semantic",
              question: "Is this a shipping notification for an order?",
            },
          ],
        },
        actions: [{ type: "telegram_notify", template: "summary" }],
      },
    },
  },
];

const EXAMPLE_BLOCK = COMPILER_EXAMPLES.map(
  (example) =>
    `Input: ${JSON.stringify(example.input)}\nOutput: ${JSON.stringify(example.output)}`,
).join("\n\n");

export const COMPILER_SYSTEM_PROMPT = `You compile a user's plain-English email automation into ONE JSON object for MailPilot.

Return exactly one of these two JSON shapes:

{"status":"ok","name":"short automation name","rule":{"trigger":{"type":"new_email"},"conditions":{"all":[Condition],"any":[Condition]},"actions":[Action]}}

{"status":"unsupported","reason":"short reason naming the unsupported action"}

Use "unsupported" ONLY when the user asks for an ACTION that is not in the supported action list below: forwarding, sending/replying/drafting email, deleting/trashing, snoozing, marking unread, moving to spam, unsubscribing, or blocking senders.
Words like "reply", "send", "deleted", "blocked", or "remove the star" are fine when they appear inside a CONDITION or when they map to a supported action. Do not reject a request just because one of those words appears.
- "star emails that need a reply" is a semantic condition, not a reply action.
- "remove the star from newsletters" means the supported unstar action.
- "notify me about deleted account warnings" is a condition about email content.
- "send me a Telegram alert when my order ships" is the supported telegram_notify action.
Only return "unsupported" when the requested action itself cannot be expressed with the supported action list.

Conditions (matching is case-insensitive):
- {"type":"from_contains","value":"acme"}
- {"type":"from_domain","value":"acme.com"}
- {"type":"subject_contains","value":"invoice"}
- {"type":"body_contains","value":"deadline"}
- {"type":"to_contains","value":"team@acme.com"}
- {"type":"has_attachment"}
- {"type":"has_label","label":"Finance"}
- {"type":"semantic","question":"Is this an interview invitation?"}

Rules for conditions:
- Every condition in "all" must match. If "any" is present and non-empty, at least one of those must also match. Use "any" only for OR logic.
- Prefer deterministic conditions whenever the user names a concrete sender, domain, address, subject word, label, or attachment requirement. Use "semantic" only for meaning-based conditions (topic, intent, urgency, ...).
- A deterministic condition needs a LITERAL value the user actually wrote (an email address, a domain like "acme.com", a specific person or company name, a quoted word). NEVER invent a literal from a category: "recruiters", "my bank", "my professor", "newsletters", "colleagues", "clients" are categories — real senders rarely contain that word in their address (a recruiter writes from jane@google.com). Express categories as ONE semantic question, e.g. "Is this email from a recruiter about a job interview?". Do not add a from_contains/subject_contains guess alongside it.
- A semantic question must be a yes/no question about ONE email, 5-200 characters, ending in "?".
- "all" is required and may be [] only when the automation truly applies to every new email. Omit "any" unless it is needed.

Actions (only these are supported; use 1 to 5):
- {"type":"star"}
- {"type":"unstar"}
- {"type":"add_label","label":"Finance"}
- {"type":"archive"}
- {"type":"mark_read"}
- {"type":"create_calendar_event"}
- {"type":"telegram_notify","template":"summary"} or {"template":"full"}
- {"type":"followup_reminder","days":7}  (days is an integer from 1 to 30)
Do not repeat an action type, except add_label may appear more than once.
Never invent actions. If the requested action is not listed above, return the "unsupported" shape instead.
Output JSON only, with no markdown and no commentary.

Examples:

${EXAMPLE_BLOCK}`;

function buildCompilerMessages(text: string): ChatMessage[] {
  return [
    { role: "system", content: COMPILER_SYSTEM_PROMPT },
    { role: "user", content: text },
  ];
}

function collectWarnings(rule: CompiledRule): string[] {
  const warnings: string[] = [];
  const hasAll = rule.conditions.all.length > 0;
  const hasAny = (rule.conditions.any?.length ?? 0) > 0;
  if (!hasAll && !hasAny) {
    warnings.push(
      "This rule has no conditions: this will run on every email.",
    );
  }
  if (rule.actions.some((action) => action.type === "archive")) {
    warnings.push("Archived emails leave your inbox.");
  }
  return warnings;
}

function compileErrorMessage(error: unknown): string {
  if (error instanceof z.ZodError) {
    const first = error.issues[0];
    const detail = first
      ? `${first.path.join(".") || "rule"}: ${first.message}`
      : "invalid rule";
    return `Could not compile that automation into a supported rule (${detail}). ${SUPPORTED_ACTIONS_MESSAGE}`;
  }
  return "Could not compile that automation right now. Please try again.";
}

/** Compile a plain-English automation into a validated `CompiledRule`. */
export async function compileAutomation(
  text: string,
  llm: LLMProvider,
): Promise<CompileResult> {
  const input = text.trim();
  if (!input) {
    return {
      ok: false,
      error: "Please describe what this automation should do.",
    };
  }
  if (input.length > MAX_INPUT_LENGTH) {
    return {
      ok: false,
      error: `That description is too long (max ${MAX_INPUT_LENGTH} characters).`,
    };
  }

  try {
    const output = await llm.generateJSON({
      schema: compilerOutputSchema,
      messages: buildCompilerMessages(input),
      temperature: 0,
    });

    if (output.status === "unsupported") {
      return unsupportedResult(output.reason);
    }

    return {
      ok: true,
      name: output.name,
      rule: output.rule,
      description: describeRule(output.rule),
      warnings: collectWarnings(output.rule),
    };
  } catch (error) {
    return { ok: false, error: compileErrorMessage(error) };
  }
}
