import { describe, expect, it } from "vitest";

import {
  describeAction,
  describeCondition,
  describeRule,
} from "@/lib/engine/describe";
import {
  parseRule,
  type Action,
  type Condition,
} from "@/lib/engine/rule-schema";

describe("describeCondition", () => {
  it.each<[Condition, string]>([
    [
      { type: "from_contains", value: "acme.com" },
      'from a sender whose address contains "acme.com"',
    ],
    [{ type: "from_domain", value: "acme.com" }, "from a domain ending in acme.com"],
    [
      { type: "subject_contains", value: "invoice" },
      'with "invoice" in the subject',
    ],
    [{ type: "body_contains", value: "deadline" }, 'mentioning "deadline"'],
    [
      { type: "to_contains", value: "team@acme.com" },
      'to an address containing "team@acme.com"',
    ],
    [{ type: "has_attachment" }, "with an attachment"],
    [{ type: "has_label", label: "Finance" }, 'with the label "Finance"'],
    [
      { type: "semantic", question: "Is this urgent?" },
      "it is about: 'Is this urgent?'",
    ],
  ])("renders %#", (condition, expected) => {
    expect(describeCondition(condition)).toBe(expected);
  });
});

describe("describeAction", () => {
  it.each<[Action, string]>([
    [{ type: "star" }, "star it"],
    [{ type: "unstar" }, "unstar it"],
    [{ type: "add_label", label: "Finance" }, 'add the label "Finance"'],
    [{ type: "archive" }, "archive it"],
    [{ type: "mark_read" }, "mark it as read"],
    [{ type: "create_calendar_event" }, "add it to my calendar"],
    [{ type: "telegram_notify", template: "summary" }, "notify me on Telegram"],
    [
      { type: "telegram_notify", template: "full" },
      "send me the full email on Telegram",
    ],
    [{ type: "followup_reminder", days: 1 }, "remind me in 1 day"],
    [{ type: "followup_reminder", days: 7 }, "remind me in 7 days"],
  ])("renders %#", (action, expected) => {
    expect(describeAction(action)).toBe(expected);
  });
});

describe("describeRule", () => {
  it("renders the recruiter example", () => {
    const rule = parseRule({
      trigger: { type: "new_email" },
      conditions: {
        all: [
          { type: "from_domain", value: "acme.com" },
          {
            type: "semantic",
            question: "Is this an interview invitation?",
          },
        ],
      },
      actions: [
        { type: "star" },
        { type: "telegram_notify", template: "summary" },
      ],
    });

    expect(describeRule(rule)).toBe(
      "When a new email arrives from a domain ending in acme.com and it is about: " +
        "'Is this an interview invitation?', then star it and notify me on Telegram.",
    );
  });

  it("renders all + any groups and several actions", () => {
    const rule = parseRule({
      trigger: { type: "new_email" },
      conditions: {
        all: [
          { type: "from_domain", value: "acme.com" },
          { type: "subject_contains", value: "invoice" },
        ],
        any: [
          { type: "from_domain", value: "stripe.com" },
          { type: "from_domain", value: "paypal.com" },
        ],
      },
      actions: [
        { type: "add_label", label: "Finance" },
        { type: "archive" },
        { type: "telegram_notify", template: "full" },
        { type: "followup_reminder", days: 7 },
      ],
    });

    expect(describeRule(rule)).toBe(
      'When a new email arrives from a domain ending in acme.com and with "invoice" ' +
        "in the subject and either from a domain ending in stripe.com or from a " +
        'domain ending in paypal.com, then add the label "Finance", archive it, ' +
        "send me the full email on Telegram and remind me in 7 days.",
    );
  });

  it("renders a rule with no conditions", () => {
    const rule = parseRule({
      trigger: { type: "new_email" },
      conditions: { all: [] },
      actions: [{ type: "archive" }],
    });

    expect(describeRule(rule)).toBe("When a new email arrives, then archive it.");
  });

  it("renders an any-only rule with either wording", () => {
    const rule = parseRule({
      trigger: { type: "new_email" },
      conditions: {
        all: [],
        any: [
          { type: "from_domain", value: "a.com" },
          { type: "from_domain", value: "b.com" },
        ],
      },
      actions: [{ type: "star" }],
    });

    expect(describeRule(rule)).toBe(
      "When a new email arrives either from a domain ending in a.com or from a " +
        "domain ending in b.com, then star it.",
    );
  });

  it("renders the singular day and label condition", () => {
    const rule = parseRule({
      trigger: { type: "new_email" },
      conditions: {
        all: [
          { type: "has_label", label: "Taxes" },
          { type: "has_attachment" },
        ],
      },
      actions: [
        { type: "mark_read" },
        { type: "followup_reminder", days: 1 },
      ],
    });

    expect(describeRule(rule)).toBe(
      'When a new email arrives with the label "Taxes" and with an attachment, ' +
        "then mark it as read and remind me in 1 day.",
    );
  });
});
