import { describe, expect, it } from "vitest";

import { parseRule } from "@/lib/engine/rule-schema";

const trigger = { type: "new_email" } as const;

function ruleWith(
  conditions: unknown,
  actions: unknown,
): Record<string, unknown> {
  return { trigger, conditions, actions };
}

describe("rule-schema", () => {
  it("parses a rule using every condition type", () => {
    const rule = parseRule(
      ruleWith(
        {
          all: [
            { type: "from_contains", value: " Recruiter " },
            { type: "from_domain", value: "acme.com" },
            { type: "subject_contains", value: "Interview" },
            { type: "body_contains", value: "Tuesday" },
            { type: "to_contains", value: "jobs@acme.com" },
            { type: "has_attachment" },
            { type: "has_label", label: " Jobs " },
            { type: "semantic", question: "Is this an interview invitation?" },
          ],
          any: [{ type: "from_domain", value: "acme.co" }],
        },
        [{ type: "star" }],
      ),
    );

    expect(rule.trigger).toEqual({ type: "new_email" });
    expect(rule.conditions.all).toHaveLength(8);
    expect(rule.conditions.all[0]).toEqual({
      type: "from_contains",
      value: "Recruiter",
    });
    expect(rule.conditions.all[6]).toEqual({
      type: "has_label",
      label: "Jobs",
    });
    expect(rule.conditions.any).toHaveLength(1);
  });

  it("accepts empty all and empty any (meaning every email)", () => {
    const rule = parseRule(ruleWith({ all: [], any: [] }, [{ type: "star" }]));
    expect(rule.conditions.all).toEqual([]);
    expect(rule.conditions.any).toEqual([]);
  });

  it.each([
    { type: "star" },
    { type: "unstar" },
    { type: "add_label", label: "Finance" },
    { type: "archive" },
    { type: "mark_read" },
    { type: "create_calendar_event" },
    { type: "telegram_notify", template: "summary" },
    { type: "telegram_notify", template: "full" },
    { type: "followup_reminder", days: 1 },
    { type: "followup_reminder", days: 30 },
  ])("accepts supported action %#", (action) => {
    const rule = parseRule(ruleWith({ all: [] }, [action]));
    expect(rule.actions).toHaveLength(1);
  });

  it.each([
    { type: "forward" },
    { type: "forward_email", to: "boss@example.com" },
    { type: "send_email", body: "hi" },
    { type: "reply" },
    { type: "delete" },
    { type: "trash" },
    { type: "snooze" },
    { type: "unknown_action" },
  ])("rejects unsupported action %#", (action) => {
    expect(() => parseRule(ruleWith({ all: [] }, [action]))).toThrow();
  });

  it("rejects unknown conditions and extra keys", () => {
    expect(() =>
      parseRule(ruleWith({ all: [{ type: "from_equals", value: "x" }] }, [])),
    ).toThrow();

    expect(() =>
      parseRule(
        ruleWith(
          { all: [{ type: "from_contains", value: "x", regex: true }] },
          [{ type: "star" }],
        ),
      ),
    ).toThrow();

    expect(() =>
      parseRule({
        trigger,
        conditions: { all: [] },
        actions: [{ type: "star" }],
        extra: true,
      }),
    ).toThrow();
  });

  it("rejects duplicate action types, except add_label", () => {
    expect(() =>
      parseRule(
        ruleWith({ all: [] }, [{ type: "star" }, { type: "star" }]),
      ),
    ).toThrow(/Duplicate action/);

    expect(() =>
      parseRule(
        ruleWith(
          { all: [] },
          [
            { type: "add_label", label: "One" },
            { type: "add_label", label: "Two" },
            { type: "star" },
          ],
        ),
      ),
    ).not.toThrow();
  });

  it("enforces 1 to 5 actions", () => {
    expect(() => parseRule(ruleWith({ all: [] }, []))).toThrow();

    expect(() =>
      parseRule(
        ruleWith(
          { all: [] },
          [
            { type: "add_label", label: "1" },
            { type: "add_label", label: "2" },
            { type: "add_label", label: "3" },
            { type: "add_label", label: "4" },
            { type: "add_label", label: "5" },
            { type: "add_label", label: "6" },
          ],
        ),
      ),
    ).toThrow();
  });

  it("enforces semantic question length of 5 to 200 characters", () => {
    expect(() =>
      parseRule(
        ruleWith(
          { all: [{ type: "semantic", question: "Why?" }] },
          [{ type: "star" }],
        ),
      ),
    ).toThrow();

    expect(() =>
      parseRule(
        ruleWith(
          { all: [{ type: "semantic", question: "x".repeat(201) }] },
          [{ type: "star" }],
        ),
      ),
    ).toThrow();

    expect(() =>
      parseRule(
        ruleWith(
          { all: [{ type: "semantic", question: "Is it?" }] },
          [{ type: "star" }],
        ),
      ),
    ).not.toThrow();
  });

  it("enforces follow-up days as an integer from 1 to 30", () => {
    for (const days of [0, 31, 1.5, -2]) {
      expect(() =>
        parseRule(ruleWith({ all: [] }, [{ type: "followup_reminder", days }])),
      ).toThrow();
    }
  });

  it("rejects malformed telegram templates", () => {
    expect(() =>
      parseRule(
        ruleWith({ all: [] }, [{ type: "telegram_notify", template: "short" }]),
      ),
    ).toThrow();
  });
});
