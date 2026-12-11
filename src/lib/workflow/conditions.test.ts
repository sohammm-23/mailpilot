import { describe, expect, it } from "vitest";

import {
  evaluateConditions,
  extractDomain,
  toNumber,
} from "@/lib/workflow/conditions";
import type { TemplateScope } from "@/lib/workflow/template";
import type { Condition } from "@/lib/workflow/types";

const scope: TemplateScope = {
  trigger: {
    amount: "₹1,299.50",
    negative: "(500)",
    name: "Swiggy",
    from: '"Jane Doe" <jane@team.ACME.com>',
    url: "https://mail.google.com/inbox",
    empty: "",
    nothing: null,
    count: 3,
    active: true,
    inactive: false,
  },
  steps: {
    s1: {
      status: "Food",
      labels: ["Food", "Travel"],
      merchant: "Swiggy",
    },
  },
};

function evaluate(condition: Condition, mode: "all" | "any" = "all") {
  return evaluateConditions([condition], scope, mode);
}

describe("toNumber", () => {
  it("strips currency symbols, commas and surrounding units", () => {
    expect(toNumber("₹1,299.50")).toBe(1299.5);
    expect(toNumber("$1,000")).toBe(1000);
    expect(toNumber("Rs. 1,299")).toBe(1299);
    expect(toNumber("1234.5")).toBe(1234.5);
    expect(toNumber("1.2k")).toBe(1.2);
    expect(toNumber(-42)).toBe(-42);
  });

  it("treats accounting parentheses as negative", () => {
    expect(toNumber("(500)")).toBe(-500);
  });

  it("returns NaN for missing/non-numeric values", () => {
    expect(toNumber(null)).toBeNaN();
    expect(toNumber(undefined)).toBeNaN();
    expect(toNumber("no number here")).toBeNaN();
  });
});

describe("numeric comparisons", () => {
  it("coerces currency strings for gt/gte/lt/lte", () => {
    expect(evaluate({ left: "{{trigger.amount}}", op: "gt", right: 1000 }).pass).toBe(true);
    expect(evaluate({ left: "{{trigger.amount}}", op: "gte", right: 1299.5 }).pass).toBe(true);
    expect(evaluate({ left: "{{trigger.amount}}", op: "lt", right: 1000 }).pass).toBe(false);
    expect(evaluate({ left: "{{trigger.amount}}", op: "lte", right: 1299.5 }).pass).toBe(true);
  });

  it("supports negative amounts", () => {
    expect(evaluate({ left: "{{trigger.negative}}", op: "lt", right: 0 }).pass).toBe(true);
    expect(evaluate({ left: "{{trigger.negative}}", op: "eq", right: -500 }).pass).toBe(true);
  });

  it("fails numeric comparisons when the left side is missing", () => {
    expect(evaluate({ left: "{{trigger.nothing}}", op: "gt", right: 0 }).pass).toBe(false);
  });
});

describe("equality", () => {
  it("compares strings case-insensitively", () => {
    expect(evaluate({ left: "{{s1.status}}", op: "eq", right: "food" }).pass).toBe(true);
    expect(evaluate({ left: "{{s1.status}}", op: "neq", right: "food" }).pass).toBe(false);
  });

  it("compares numbers numerically and booleans as booleans", () => {
    expect(evaluate({ left: "{{trigger.count}}", op: "eq", right: 3 }).pass).toBe(true);
    expect(evaluate({ left: "{{trigger.active}}", op: "eq", right: true }).pass).toBe(true);
    expect(evaluate({ left: "{{trigger.inactive}}", op: "eq", right: false }).pass).toBe(true);
  });
});

describe("string operators", () => {
  it("contains / not_contains are case-insensitive", () => {
    expect(evaluate({ left: "{{trigger.name}}", op: "contains", right: "WIG" }).pass).toBe(true);
    expect(evaluate({ left: "{{trigger.name}}", op: "not_contains", right: "zomato" }).pass).toBe(true);
    expect(evaluate({ left: "{{trigger.name}}", op: "not_contains", right: "swig" }).pass).toBe(false);
  });

  it("starts_with / ends_with", () => {
    expect(evaluate({ left: "{{s1.merchant}}", op: "starts_with", right: "SW" }).pass).toBe(true);
    expect(evaluate({ left: "{{s1.merchant}}", op: "ends_with", right: "GGY" }).pass).toBe(true);
    expect(evaluate({ left: "{{s1.merchant}}", op: "ends_with", right: "zomato" }).pass).toBe(false);
  });

  it("does not match a missing left side for contains", () => {
    expect(evaluate({ left: "{{trigger.nothing}}", op: "contains", right: "" }).pass).toBe(false);
    expect(evaluate({ left: "{{trigger.nothing}}", op: "not_contains", right: "x" }).pass).toBe(true);
  });
});

describe("matches_domain", () => {
  it("matches an exact domain from an email address", () => {
    expect(
      evaluate({ left: "{{trigger.from}}", op: "matches_domain", right: "acme.com" }).pass,
    ).toBe(true);
  });

  it("matches subdomains but not suffixes in the middle", () => {
    expect(extractDomain("jane@team.acme.com")).toBe("team.acme.com");
    expect(
      evaluate({ left: "{{trigger.from}}", op: "matches_domain", right: "team.acme.com" }).pass,
    ).toBe(true);
    expect(
      evaluate({ left: "{{trigger.from}}", op: "matches_domain", right: "other-acme.com" }).pass,
    ).toBe(false);
  });

  it("extracts domains from URLs and accepts @domain / bare domain", () => {
    expect(extractDomain("https://mail.google.com/inbox")).toBe("mail.google.com");
    expect(
      evaluate({ left: "{{trigger.url}}", op: "matches_domain", right: "google.com" }).pass,
    ).toBe(true);
    expect(
      evaluate({ left: "jane@acme.com", op: "matches_domain", right: "@acme.com" }).pass,
    ).toBe(true);
  });

  it("fails when either side is not a usable domain", () => {
    expect(evaluate({ left: "{{trigger.nothing}}", op: "matches_domain", right: "acme.com" }).pass).toBe(false);
    expect(evaluate({ left: "{{trigger.from}}", op: "matches_domain" }).pass).toBe(false);
  });
});

describe("exists / is_true / is_false", () => {
  it("treats '', null and undefined as missing", () => {
    expect(evaluate({ left: "{{trigger.empty}}", op: "exists" }).pass).toBe(false);
    expect(evaluate({ left: "{{trigger.empty}}", op: "not_exists" }).pass).toBe(true);
    expect(evaluate({ left: "{{trigger.nothing}}", op: "exists" }).pass).toBe(false);
    expect(evaluate({ left: "{{trigger.missing}}", op: "not_exists" }).pass).toBe(true);
    expect(evaluate({ left: "{{trigger.count}}", op: "exists" }).pass).toBe(true);
    expect(evaluate({ left: "{{trigger.inactive}}", op: "exists" }).pass).toBe(true);
  });

  it("coerces common truthy/falsey strings", () => {
    expect(evaluate({ left: "{{trigger.active}}", op: "is_true" }).pass).toBe(true);
    expect(evaluate({ left: "{{trigger.inactive}}", op: "is_false" }).pass).toBe(true);
    expect(evaluate({ left: "yes", op: "is_true" }).pass).toBe(true);
    expect(evaluate({ left: "0", op: "is_false" }).pass).toBe(true);
    expect(evaluate({ left: "{{trigger.nothing}}", op: "is_false" }).pass).toBe(true);
  });
});

describe("in", () => {
  it("matches an array case-insensitively or numerically", () => {
    expect(evaluate({ left: "{{s1.status}}", op: "in", right: ["food", "travel"] }).pass).toBe(true);
    expect(evaluate({ left: "{{trigger.count}}", op: "in", right: [1, 3] }).pass).toBe(true);
    expect(evaluate({ left: "{{s1.status}}", op: "in", right: ["Travel"] }).pass).toBe(false);
  });

  it("fails when the right side is not an array", () => {
    expect(evaluate({ left: "{{s1.status}}", op: "in", right: "Food" }).pass).toBe(false);
  });
});

describe("modes and reasons", () => {
  it("requires every condition in 'all' mode", () => {
    const result = evaluateConditions(
      [
        { left: "{{trigger.count}}", op: "gt", right: 1 },
        { left: "{{trigger.name}}", op: "eq", right: "zomato" },
      ],
      scope,
      "all",
    );
    expect(result.pass).toBe(false);
    expect(result.reasons).toHaveLength(2);
    expect(result.reasons[0]).toContain("pass");
    expect(result.reasons[1]).toContain("fail");
  });

  it("requires at least one condition in 'any' mode", () => {
    const result = evaluateConditions(
      [
        { left: "{{trigger.count}}", op: "gt", right: 100 },
        { left: "{{trigger.name}}", op: "eq", right: "swiggy" },
      ],
      scope,
      "any",
    );
    expect(result.pass).toBe(true);
    expect(result.reasons).toHaveLength(2);
  });

  it("passes an empty list", () => {
    expect(evaluateConditions([], scope, "all")).toEqual({ pass: true, reasons: [] });
    expect(evaluateConditions([], scope, "any")).toEqual({ pass: true, reasons: [] });
  });
});
