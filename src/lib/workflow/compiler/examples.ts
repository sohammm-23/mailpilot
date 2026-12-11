/**
 * Few-shot examples for the v2 compiler prompt.
 *
 * `types` is derived from the example itself; `filterExamples` only keeps an
 * example when EVERY type it uses is registered in the passed-in integrations,
 * so a prompt never teaches the model about an integration the user does not
 * have.
 *
 * The type/field names below mirror the planned gmail/calendar/ios/sheets/push/
 * schedule/youtube catalogs. Keep them in sync with src/lib/integrations/*.
 */
import type { Integration } from "@/lib/workflow/types";

import type { CompilerOutput } from "@/lib/workflow/compiler/schema";

export type CompilerExample = {
  request: string;
  response: CompilerOutput;
  /** Trigger + step types this example needs to be offered. */
  types: string[];
};

function example(request: string, response: CompilerOutput): CompilerExample {
  const types =
    response.status === "ok"
      ? [
          response.workflow.trigger.type,
          ...response.workflow.steps.map((step) => step.type),
        ]
      : [];
  return { request, response, types: [...new Set(types)] };
}

export const COMPILER_EXAMPLES: CompilerExample[] = [
  example("When I get an SMS saying my account is debited, log it to my Expenses sheet", {
    status: "ok",
    name: "Log bank debits",
    workflow: {
      version: 2,
      trigger: { type: "ios.message_received", config: {} },
      steps: [
        {
          id: "s1",
          type: "ai.extract",
          input: {
            fields: [
              {
                name: "amount",
                type: "number",
                description: "amount debited in rupees",
              },
              {
                name: "merchant",
                type: "string",
                description: "who was paid",
              },
              {
                name: "category",
                type: "string",
                description: "Food, Travel, Shopping, Bills, Other",
              },
            ],
            text: "{{trigger.text}}",
          },
        },
        {
          id: "s2",
          type: "filter",
          input: {
            all: [{ left: "{{s1.amount}}", op: "gt", right: 0 }],
          },
        },
        {
          id: "s3",
          type: "sheets.append_row",
          input: {
            sheet: "Expenses",
            values: [
              "{{trigger.receivedAt}}",
              "{{s1.merchant}}",
              "{{s1.category}}",
              "{{s1.amount}}",
            ],
          },
        },
        {
          id: "s4",
          type: "push.notify",
          input: {
            title: "Expense logged",
            body: "₹{{s1.amount}} at {{s1.merchant}}",
          },
        },
      ],
    },
  }),

  example("Put my Amazon delivery date on my calendar when the order email arrives", {
    status: "ok",
    name: "Amazon deliveries",
    workflow: {
      version: 2,
      trigger: { type: "gmail.new_email", config: {} },
      steps: [
        {
          id: "s1",
          type: "filter",
          input: {
            all: [
              {
                left: "{{trigger.fromAddress}}",
                op: "matches_domain",
                right: "amazon.in",
              },
            ],
          },
        },
        {
          id: "s2",
          type: "ai.extract",
          input: {
            fields: [
              { name: "order", type: "string", description: "order name or number" },
              {
                name: "deliveryDate",
                type: "date",
                description: "expected delivery date",
              },
            ],
            text: "{{trigger.subject}} {{trigger.body}}",
          },
        },
        {
          id: "s3",
          type: "calendar.create_event",
          input: {
            title: "Delivery: {{s2.order}}",
            start: "{{s2.deliveryDate}}",
            end: "{{s2.deliveryDate}}",
            allDay: true,
            description: "Amazon order delivery",
          },
        },
      ],
    },
  }),

  example("Star emails from recruiters about interview invitations", {
    status: "ok",
    name: "Recruiter interviews",
    workflow: {
      version: 2,
      trigger: { type: "gmail.new_email", config: {} },
      steps: [
        {
          id: "s1",
          type: "ai.classify",
          input: {
            text: "{{trigger.body}}",
            question:
              "Is this email from a recruiter or employer about a job interview?",
          },
        },
        {
          id: "s2",
          type: "filter",
          input: { all: [{ left: "{{s1.answer}}", op: "is_true" }] },
        },
        { id: "s3", type: "gmail.star", input: { gmailId: "{{trigger.gmailId}}" } },
      ],
    },
  }),

  example("Label emails from amazon.in as Orders", {
    status: "ok",
    name: "Amazon orders",
    workflow: {
      version: 2,
      trigger: { type: "gmail.new_email", config: { from: "amazon.in" } },
      steps: [
        {
          id: "s1",
          type: "gmail.add_label",
          input: { gmailId: "{{trigger.gmailId}}", label: "Orders" },
        },
      ],
    },
  }),

  example("When I get an SMS with a train PNR, add the journey to my calendar", {
    status: "ok",
    name: "Train journeys",
    workflow: {
      version: 2,
      trigger: { type: "ios.message_received", config: {} },
      steps: [
        {
          id: "s1",
          type: "ai.extract",
          input: {
            fields: [
              { name: "pnr", type: "string", description: "PNR number" },
              { name: "train", type: "string", description: "train name or number" },
              {
                name: "journeyDate",
                type: "date",
                description: "date of travel",
              },
            ],
            text: "{{trigger.text}}",
          },
        },
        {
          id: "s2",
          type: "filter",
          input: { all: [{ left: "{{s1.pnr}}", op: "exists" }] },
        },
        {
          id: "s3",
          type: "calendar.create_event",
          input: {
            title: "Train {{s1.train}} (PNR {{s1.pnr}})",
            start: "{{s1.journeyDate}}",
            end: "{{s1.journeyDate}}",
            allDay: true,
          },
        },
      ],
    },
  }),

  example("When my YouTube channel posts a new video, send me a push with a summary", {
    status: "ok",
    name: "New YouTube video",
    workflow: {
      version: 2,
      trigger: { type: "youtube.new_video", config: { channel: "MyChannel" } },
      steps: [
        {
          id: "s1",
          type: "ai.summarize",
          input: { text: "{{trigger.description}}" },
        },
        {
          id: "s2",
          type: "push.notify",
          input: {
            title: "New video: {{trigger.title}}",
            body: "{{s1.summary}}",
          },
        },
      ],
    },
  }),

  example("Every Monday at 9am send me a summary of the week ahead", {
    status: "ok",
    name: "Weekly summary",
    workflow: {
      version: 2,
      trigger: {
        type: "schedule.cron",
        config: { cron: "0 9 * * 1", timeZone: "Asia/Kolkata" },
      },
      steps: [
        {
          id: "s1",
          type: "ai.summarize",
          input: { text: "Plan the week: review my expenses and upcoming tasks." },
        },
        {
          id: "s2",
          type: "push.notify",
          input: { title: "Weekly summary", body: "{{s1.summary}}" },
        },
      ],
    },
  }),

  example("Add my mom's birthday on 12 March every year", {
    status: "ok",
    name: "Mom's birthday",
    workflow: {
      version: 2,
      trigger: { type: "core.run_once", config: {} },
      steps: [
        {
          id: "s1",
          type: "calendar.create_event",
          input: {
            title: "Mom's birthday",
            start: "2027-03-12",
            end: "2027-03-13",
            allDay: true,
            repeat: { frequency: "yearly" },
          },
        },
      ],
    },
  }),

  example("Every day at 8am push me today's date and any reminders", {
    status: "ok",
    name: "Daily date push",
    workflow: {
      version: 2,
      trigger: {
        type: "schedule.cron",
        config: { cron: "0 8 * * *", timeZone: "Asia/Kolkata" },
      },
      steps: [
        {
          id: "s1",
          type: "push.notify",
          input: { title: "Today", body: "Today is {{trigger.firedAt}}" },
        },
      ],
    },
    notDone: [
      "Reading iPhone Reminders is not supported; MailPilot can only push its own notifications.",
    ],
  }),

  example("When I get an Amazon email, star it and forward it to my wife", {
    status: "ok",
    name: "Star Amazon emails",
    workflow: {
      version: 2,
      trigger: { type: "gmail.new_email", config: { from: "amazon.in" } },
      steps: [
        {
          id: "s1",
          type: "gmail.star",
          input: { gmailId: "{{trigger.gmailId}}" },
        },
      ],
    },
    notDone: [
      "Forwarding email to your wife is not supported; MailPilot can only create drafts.",
    ],
  }),

  example("Forward invoices to my accountant", {
    status: "unsupported",
    reason:
      "MailPilot cannot forward or send emails; Gmail actions can only star, label or archive messages (drafts only).",
  }),

  example("Post on Instagram when I upload to YouTube", {
    status: "unsupported",
    reason:
      "Posting to Instagram is not supported; MailPilot cannot publish to social networks.",
  }),

  example("Log my expenses", {
    status: "needs_info",
    question:
      "Where do your expenses come from — a bank SMS, an email, or a spreadsheet? And which sheet should they be logged to?",
  }),
];

/** Only offer examples whose trigger and step types are all registered. */
export function filterExamples(integrations: Integration[]): CompilerExample[] {
  const known = new Set<string>();
  for (const integration of integrations) {
    for (const trigger of integration.triggers) known.add(trigger.type);
    for (const action of integration.actions) known.add(action.type);
  }
  return COMPILER_EXAMPLES.filter((candidate) =>
    candidate.types.every((type) => known.has(type)),
  );
}
