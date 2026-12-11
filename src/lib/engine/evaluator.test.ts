import { describe, expect, it } from "vitest";

import type { EmailFacts } from "@/lib/email/types";
import {
  evaluateDeterministic,
  evaluateRules,
  type SemanticAnswerer,
} from "@/lib/engine/evaluator";
import { parseRule, type CompiledRule } from "@/lib/engine/rule-schema";

const Q1 = "Is this an interview invitation?";
const Q2 = "Is this urgent?";

function makeEmail(overrides: Partial<EmailFacts> = {}): EmailFacts {
  return {
    gmailId: "msg-1",
    threadId: "thread-1",
    from: '"Jane Doe" <Jane@Acme.com>',
    fromAddress: "jane@acme.com",
    to: "Soham <soham@example.com>",
    subject: "Interview invitation for Tuesday",
    snippet: "We would like to schedule a chat.",
    bodyText: "Hello, we would like to schedule an interview on Tuesday.",
    labelIds: ["INBOX", "Label_Jobs"],
    hasAttachment: true,
    receivedAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides,
  };
}

function makeRule(
  conditions: Record<string, unknown>,
  actions: unknown[] = [{ type: "star" }],
): CompiledRule {
  return parseRule({
    trigger: { type: "new_email" },
    conditions,
    actions,
  });
}

describe("evaluateDeterministic", () => {
  it.each([
    [{ type: "from_contains", value: "JANE@" }, true],
    [{ type: "from_contains", value: "jane doe" }, true],
    [{ type: "from_contains", value: "nobody" }, false],
    [{ type: "from_domain", value: "acme.com" }, true],
    [{ type: "from_domain", value: "Acme.COM" }, true],
    [{ type: "from_domain", value: "mail.acme.com" }, false],
    [{ type: "subject_contains", value: "interview" }, true],
    [{ type: "body_contains", value: "SCHEDULE" }, true],
    [{ type: "to_contains", value: "soham@example.com" }, true],
    [{ type: "has_attachment" }, true],
    [{ type: "has_label", label: "label_jobs" }, true],
    [{ type: "has_label", label: "Finance" }, false],
  ])("matches condition %j -> %s", (condition, expected) => {
    const rule = makeRule({ all: [condition] });
    expect(evaluateDeterministic(rule, makeEmail())).toEqual({
      pass: expected,
      pendingSemantic: [],
    });
  });

  it("matches from_domain exactly, as a subdomain, but not as a suffix trick", () => {
    const subdomain = makeEmail({
      from: "Jane <jane@mail.acme.com>",
      fromAddress: "jane@mail.acme.com",
    });
    const lookalike = makeEmail({
      from: "Jane <jane@evilacme.com>",
      fromAddress: "jane@evilacme.com",
    });
    const nested = makeEmail({
      from: "Jane <jane@acme.com.evil.com>",
      fromAddress: "jane@acme.com.evil.com",
    });

    expect(
      evaluateDeterministic(makeRule({ all: [{ type: "from_domain", value: "acme.com" }] }), subdomain).pass,
    ).toBe(true);
    expect(
      evaluateDeterministic(makeRule({ all: [{ type: "from_domain", value: "acme.com" }] }), lookalike).pass,
    ).toBe(false);
    expect(
      evaluateDeterministic(makeRule({ all: [{ type: "from_domain", value: "acme.com" }] }), nested).pass,
    ).toBe(false);
  });

  it("requires all conditions and reports pending semantics", () => {
    const rule = makeRule({
      all: [
        { type: "from_domain", value: "acme.com" },
        { type: "semantic", question: Q1 },
      ],
    });

    expect(evaluateDeterministic(rule, makeEmail())).toEqual({
      pass: true,
      pendingSemantic: [Q1],
    });
  });

  it("never asks semantics for a rule that already failed deterministically", () => {
    const rule = makeRule({
      all: [
        { type: "from_domain", value: "other.com" },
        { type: "semantic", question: Q1 },
      ],
    });

    expect(evaluateDeterministic(rule, makeEmail())).toEqual({
      pass: false,
      pendingSemantic: [],
    });
  });

  it("treats an empty any list as no extra constraint", () => {
    const rule = makeRule({
      all: [{ type: "from_domain", value: "acme.com" }],
      any: [],
    });

    expect(evaluateDeterministic(rule, makeEmail()).pass).toBe(true);
  });

  it("passes any when one deterministic condition matches", () => {
    const rule = makeRule({
      all: [],
      any: [
        { type: "from_domain", value: "other.com" },
        { type: "subject_contains", value: "interview" },
      ],
    });

    expect(evaluateDeterministic(rule, makeEmail())).toEqual({
      pass: true,
      pendingSemantic: [],
    });
  });

  it("fails any when all deterministic conditions miss", () => {
    const rule = makeRule({
      all: [],
      any: [
        { type: "from_domain", value: "other.com" },
        { type: "subject_contains", value: "invoice" },
      ],
    });

    expect(evaluateDeterministic(rule, makeEmail()).pass).toBe(false);
  });

  it("collects semantic questions inside any", () => {
    const rule = makeRule({
      all: [],
      any: [
        { type: "semantic", question: Q1 },
        { type: "semantic", question: Q2 },
      ],
    });

    expect(evaluateDeterministic(rule, makeEmail())).toEqual({
      pass: true,
      pendingSemantic: [Q1, Q2],
    });
  });

  it("does not ask any-semantics once any is already satisfied", () => {
    const rule = makeRule({
      all: [{ type: "semantic", question: Q2 }],
      any: [
        { type: "from_domain", value: "acme.com" },
        { type: "semantic", question: Q1 },
      ],
    });

    expect(evaluateDeterministic(rule, makeEmail())).toEqual({
      pass: true,
      pendingSemantic: [Q2],
    });
  });

  it("deduplicates the same question across all and any", () => {
    const rule = makeRule({
      all: [{ type: "semantic", question: Q1 }],
      any: [{ type: "semantic", question: Q1 }],
    });

    expect(evaluateDeterministic(rule, makeEmail()).pendingSemantic).toEqual([
      Q1,
    ]);
  });
});

describe("evaluateRules", () => {
  const ruleA = makeRule({
    all: [
      { type: "from_domain", value: "acme.com" },
      { type: "semantic", question: Q1 },
    ],
  });
  const ruleB = makeRule({
    all: [
      { type: "from_domain", value: "other.com" },
      { type: "semantic", question: "Is this about an interview?" },
    ],
  });
  const ruleC = makeRule(
    {
      all: [
        { type: "semantic", question: Q1 },
        { type: "semantic", question: Q2 },
      ],
    },
    [{ type: "archive" }],
  );
  const ruleD = makeRule({
    all: [{ type: "subject_contains", value: "interview" }],
  });
  const ruleE = makeRule({
    all: [{ type: "semantic", question: Q1 }],
  });

  it("batches all unique questions into exactly one answer call", async () => {
    const calls: { email: EmailFacts; questions: string[] }[] = [];
    const answer: SemanticAnswerer = async (email, questions) => {
      calls.push({ email, questions });
      return { [Q1]: true, [Q2]: false };
    };
    const email = makeEmail();

    const results = await evaluateRules(
      [
        { id: "a", rule: ruleA },
        { id: "b", rule: ruleB },
        { id: "c", rule: ruleC },
        { id: "d", rule: ruleD },
        { id: "e", rule: ruleE },
      ],
      email,
      answer,
    );

    expect(calls).toHaveLength(1);
    expect(calls[0].email).toBe(email);
    expect(calls[0].questions).toEqual([Q1, Q2]);

    expect(results).toEqual([
      {
        ruleId: "a",
        matched: true,
        reasons: [
          'from domain matches "acme.com"',
          `AI: yes to "${Q1}"`,
        ],
      },
      {
        ruleId: "b",
        matched: false,
        reasons: ['from domain does not match "other.com"'],
      },
      {
        ruleId: "c",
        matched: false,
        reasons: [`AI: no to "${Q2}"`],
      },
      {
        ruleId: "d",
        matched: true,
        reasons: ['subject contains "interview"'],
      },
      {
        ruleId: "e",
        matched: true,
        reasons: [`AI: yes to "${Q1}"`],
      },
    ]);
  });

  it("does not call the answerer when no rule has semantics", async () => {
    let called = false;
    const answer: SemanticAnswerer = async () => {
      called = true;
      return {};
    };

    const results = await evaluateRules(
      [{ id: "d", rule: ruleD }],
      makeEmail(),
      answer,
    );

    expect(called).toBe(false);
    expect(results[0].matched).toBe(true);
  });

  it("does not call the answerer for an empty rule list", async () => {
    let called = false;
    const results = await evaluateRules([], makeEmail(), async () => {
      called = true;
      return {};
    });

    expect(called).toBe(false);
    expect(results).toEqual([]);
  });

  it("satisfies any with one true semantic answer", async () => {
    const rule = makeRule({
      all: [{ type: "from_domain", value: "acme.com" }],
      any: [
        { type: "semantic", question: Q1 },
        { type: "semantic", question: Q2 },
      ],
    });
    const calls: string[][] = [];
    const answer: SemanticAnswerer = async (_email, questions) => {
      calls.push(questions);
      return { [Q1]: false, [Q2]: true };
    };

    const [result] = await evaluateRules(
      [{ id: "any", rule }],
      makeEmail(),
      answer,
    );

    expect(calls).toEqual([[Q1, Q2]]);
    expect(result.matched).toBe(true);
    expect(result.reasons).toEqual([
      'from domain matches "acme.com"',
      `AI: yes to "${Q2}"`,
    ]);
  });

  it("fails any when every semantic answer is false", async () => {
    const rule = makeRule({
      all: [],
      any: [
        { type: "semantic", question: Q1 },
        { type: "semantic", question: Q2 },
      ],
    });

    const [result] = await evaluateRules([{ id: "any", rule }], makeEmail(), async () => ({
      [Q1]: false,
      [Q2]: false,
    }));

    expect(result.matched).toBe(false);
    expect(result.reasons).toEqual([
      `AI: no to "${Q1}"`,
      `AI: no to "${Q2}"`,
    ]);
  });

  it("fails when a semantic condition in all is false even if any passes", async () => {
    const rule = makeRule({
      all: [{ type: "semantic", question: Q2 }],
      any: [{ type: "subject_contains", value: "interview" }],
    });

    const [result] = await evaluateRules([{ id: "mixed", rule }], makeEmail(), async () => ({
      [Q2]: false,
    }));

    expect(result.matched).toBe(false);
    expect(result.reasons).toEqual([`AI: no to "${Q2}"`]);
  });

  it("does not ask any-semantics when a deterministic any condition already passes", async () => {
    const rule = makeRule({
      all: [{ type: "semantic", question: Q2 }],
      any: [
        { type: "subject_contains", value: "interview" },
        { type: "semantic", question: Q1 },
      ],
    });
    const calls: string[][] = [];
    const answer: SemanticAnswerer = async (_email, questions) => {
      calls.push(questions);
      return { [Q2]: true };
    };

    const [result] = await evaluateRules(
      [{ id: "mixed", rule }],
      makeEmail(),
      answer,
    );

    expect(calls).toEqual([[Q2]]);
    expect(result.matched).toBe(true);
    expect(result.reasons).toContain('subject contains "interview"');
  });
});
