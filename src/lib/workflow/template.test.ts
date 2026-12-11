import { describe, expect, it } from "vitest";

import type { TemplateScope } from "@/lib/workflow/template";
import {
  getPath,
  resolveString,
  resolveTemplateValue,
  resolveTemplates,
} from "@/lib/workflow/template";

const scope: TemplateScope = {
  trigger: {
    text: "₹1,299.50 debited at Swiggy",
    amount: 1299.5,
    count: 3,
    flagged: true,
    nothing: null,
    items: [
      { name: "Samosa", price: 80 },
      { name: "Chai", price: 20 },
    ],
  },
  steps: {
    s1: {
      merchant: "Swiggy",
      amount: 1299.5,
      category: "Food",
      items: [{ name: "Samosa" }],
    },
    s2: null,
  },
};

describe("getPath", () => {
  it("walks object keys and numeric array indexes", () => {
    expect(getPath(scope.trigger, ["items", "1", "name"])).toBe("Chai");
    expect(getPath(scope.trigger, ["amount"])).toBe(1299.5);
    expect(getPath(scope.trigger, ["items", "0"])).toEqual({
      name: "Samosa",
      price: 80,
    });
  });

  it("returns undefined for missing paths and non-index array access", () => {
    expect(getPath(scope.trigger, ["missing", "path"])).toBeUndefined();
    expect(getPath(scope.trigger, ["items", "name"])).toBeUndefined();
    expect(getPath(null, ["anything"])).toBeUndefined();
    expect(getPath(scope.trigger, ["amount", "deeper"])).toBeUndefined();
  });
});

describe("resolveTemplates — whole templates keep their type", () => {
  it("keeps numbers as numbers", () => {
    expect(resolveTemplates({ amount: "{{ s1.amount }}" }, scope)).toEqual({
      amount: 1299.5,
    });
  });

  it("keeps booleans and arrays as-is", () => {
    expect(
      resolveTemplates(
        {
          flagged: "{{trigger.flagged}}",
          items: "{{trigger.items}}",
        },
        scope,
      ),
    ).toEqual({
      flagged: true,
      items: [
        { name: "Samosa", price: 80 },
        { name: "Chai", price: 20 },
      ],
    });
  });

  it("resolves nested paths", () => {
    expect(
      resolveTemplates({ item: "{{trigger.items.1.name}}" }, scope),
    ).toEqual({ item: "Chai" });
  });

  it("returns null for a missing whole template", () => {
    expect(
      resolveTemplates({ value: "{{trigger.nope.missing}}" }, scope),
    ).toEqual({ value: null });
    expect(resolveTemplates({ value: "{{s2.field}}" }, scope)).toEqual({
      value: null,
    });
  });
});

describe("resolveTemplates — embedded templates are stringified", () => {
  it("stringifies numbers plainly", () => {
    expect(
      resolveTemplates({ text: "Paid ₹{{s1.amount}} at {{s1.merchant}}" }, scope),
    ).toEqual({ text: "Paid ₹1299.5 at Swiggy" });
  });

  it("turns null/undefined into empty strings", () => {
    expect(
      resolveTemplates(
        { text: "[{{trigger.nothing}}][{{trigger.missing}}]" },
        scope,
      ),
    ).toEqual({ text: "[][]" });
  });

  it("serialises arrays/objects embedded in text", () => {
    expect(
      resolveTemplates({ text: "items={{trigger.items.0.name}}" }, scope),
    ).toEqual({ text: "items=Samosa" });
  });

  it("leaves strings without templates untouched", () => {
    expect(resolveTemplates({ plain: "hello world" }, scope)).toEqual({
      plain: "hello world",
    });
  });
});

describe("resolveTemplates — deep walking", () => {
  it("resolves inside arrays and nested objects without mutating the input", () => {
    const input = {
      list: ["{{trigger.count}}", "{{trigger.text}}"],
      nested: { amount: "{{s1.amount}}", keep: true },
    };

    const resolved = resolveTemplates(input, scope);

    expect(resolved).toEqual({
      list: [3, "₹1,299.50 debited at Swiggy"],
      nested: { amount: 1299.5, keep: true },
    });
    expect(input.list[0]).toBe("{{trigger.count}}");
  });
});

describe("resolveTemplateValue / resolveString", () => {
  it("returns the typed value for a whole template", () => {
    expect(resolveTemplateValue("{{s1.amount}}", scope)).toBe(1299.5);
    expect(resolveTemplateValue("  {{trigger.flagged}}  ", scope)).toBe(true);
    expect(resolveTemplateValue("{{trigger.missing}}", scope)).toBeNull();
  });

  it("interpolates embedded templates", () => {
    expect(resolveString("Hi {{s1.merchant}}!", scope)).toBe("Hi Swiggy!");
    expect(resolveString("{{trigger.count}} items", scope)).toBe("3 items");
  });
});
