import { describe, expect, it } from "vitest";
import type { z } from "zod";

import type { FieldSpec, TriggerEvent } from "@/lib/workflow/types";

import { marketsIntegration } from "./index";
import {
  evaluateQuoteCondition,
  isMarketOpen,
  normalizeSymbol,
} from "./shared";
import { priceAlertConfigSchema, priceAlertTrigger } from "./triggers";

type ZodObjectLike = { shape: Record<string, z.ZodType> };

function isZodObject(schema: unknown): schema is ZodObjectLike {
  return (
    typeof schema === "object" &&
    schema !== null &&
    "shape" in schema &&
    typeof (schema as { shape?: unknown }).shape === "object"
  );
}

function expectFieldsInSync(schema: unknown, fields: FieldSpec[], label: string) {
  expect(isZodObject(schema), `${label} must be a Zod object`).toBe(true);
  if (!isZodObject(schema)) return;

  expect(
    fields.map((field) => field.name).sort(),
    `${label} FieldSpec names`,
  ).toEqual(Object.keys(schema.shape).sort());

  for (const field of fields) {
    const optional = schema.shape[field.name].safeParse(undefined).success;
    expect(Boolean(field.required), `${label}.${field.name} required flag`).toBe(
      !optional,
    );
  }
}

describe("markets integration catalog", () => {
  it("declares every trigger FieldSpec in sync with its zod config schema", () => {
    expect(marketsIntegration.id).toBe("markets");
    expect(marketsIntegration.connection).toBe("none");
    expect(marketsIntegration.triggers).toHaveLength(1);

    for (const trigger of marketsIntegration.triggers) {
      expectFieldsInSync(trigger.configSchema, trigger.configFields, trigger.type);
    }
  });

  it("declares every action FieldSpec in sync with its zod input schema", () => {
    expect(marketsIntegration.actions).toHaveLength(1);

    for (const action of marketsIntegration.actions) {
      expectFieldsInSync(action.inputSchema, action.inputFields, action.type);
    }
  });

  it("uses unique markets.* types and literal symbols", () => {
    const triggerTypes = marketsIntegration.triggers.map((trigger) => trigger.type);
    const actionTypes = marketsIntegration.actions.map((action) => action.type);

    expect(new Set(triggerTypes).size).toBe(triggerTypes.length);
    expect(new Set(actionTypes).size).toBe(actionTypes.length);
    for (const type of [...triggerTypes, ...actionTypes]) {
      expect(type).toMatch(/^markets\./);
    }

    for (const trigger of marketsIntegration.triggers) {
      expect(
        trigger.configFields.find((field) => field.name === "symbol")?.literalOnly,
      ).toBe(true);
    }
    for (const action of marketsIntegration.actions) {
      expect(
        action.inputFields.find((field) => field.name === "symbol")?.literalOnly,
      ).toBe(true);
      expect(action.sideEffect).toBe(false);
      expect(action.undoable).toBe(false);
    }
  });

  it("documents delayed quotes, no trading and provider fragility", () => {
    const limitations = marketsIntegration.limitations?.join(" ") ?? "";
    expect(limitations).toMatch(/delayed ~15 min/);
    expect(limitations).toMatch(/no trading/);
    expect(limitations).toMatch(/Yahoo Finance/);
    expect(limitations).toMatch(/CoinGecko/);
  });
});

describe("normalizeSymbol", () => {
  it.each([
    ["^NSEI", "yahoo", "^NSEI", "equity"],
    ["nifty", "yahoo", "^NSEI", "equity"],
    ["NIFTY 50", "yahoo", "^NSEI", "equity"],
    ["NIFTY_50", "yahoo", "^NSEI", "equity"],
    ["sensex", "yahoo", "^BSESN", "equity"],
    ["banknifty", "yahoo", "^NSEBANK", "equity"],
    ["^BSESN", "yahoo", "^BSESN", "equity"],
    ["RELIANCE.NS", "yahoo", "RELIANCE.NS", "equity"],
    ["reliance.ns", "yahoo", "RELIANCE.NS", "equity"],
    ["NSE:RELIANCE", "yahoo", "RELIANCE.NS", "equity"],
    ["BSE:TCS", "yahoo", "TCS.BO", "equity"],
    ["AAPL", "yahoo", "AAPL", "equity"],
    ["aapl", "yahoo", "AAPL", "equity"],
    ["bitcoin", "coingecko", "bitcoin", "crypto"],
    ["BTC", "coingecko", "bitcoin", "crypto"],
    ["ethereum", "coingecko", "ethereum", "crypto"],
    ["ETH", "coingecko", "ethereum", "crypto"],
    ["sol", "coingecko", "solana", "crypto"],
    ["crypto:some-coin-id", "coingecko", "some-coin-id", "crypto"],
  ])("normalizes %s", (input, provider, providerId, kind) => {
    expect(normalizeSymbol(input)).toMatchObject({
      provider,
      providerId,
      displaySymbol: providerId,
      kind,
    });
  });

  it("rejects empty or malformed symbols", () => {
    expect(() => normalizeSymbol("")).toThrow(/required/);
    expect(() => normalizeSymbol("   ")).toThrow(/required/);
    expect(() => normalizeSymbol("not a $symbol")).toThrow(/not a supported/);
    expect(() => normalizeSymbol("crypto:")).toThrow(/coin id/);
  });
});

describe("isMarketOpen", () => {
  const nse = normalizeSymbol("^NSEI");
  const us = normalizeSymbol("AAPL");
  const crypto = normalizeSymbol("bitcoin");

  it("knows the NSE session (09:15–15:30 IST)", () => {
    expect(isMarketOpen(nse, new Date("2026-06-01T05:00:00.000Z"))).toBe(true); // 10:30 IST Mon
    expect(isMarketOpen(nse, new Date("2026-06-01T03:00:00.000Z"))).toBe(false); // 08:30 IST
    expect(isMarketOpen(nse, new Date("2026-06-01T10:30:00.000Z"))).toBe(false); // 16:00 IST
    expect(isMarketOpen(nse, new Date("2026-06-01T03:45:00.000Z"))).toBe(true); // 09:15 IST
    expect(isMarketOpen(nse, new Date("2026-06-06T05:00:00.000Z"))).toBe(false); // Saturday
  });

  it("knows the NYSE session (09:30–16:00 ET)", () => {
    expect(isMarketOpen(us, new Date("2026-06-01T14:00:00.000Z"))).toBe(true); // 10:00 EDT Mon
    expect(isMarketOpen(us, new Date("2026-06-01T13:00:00.000Z"))).toBe(false); // 09:00 EDT
    expect(isMarketOpen(us, new Date("2026-06-01T21:00:00.000Z"))).toBe(false); // 17:00 EDT
  });

  it("treats crypto as 24/7", () => {
    expect(isMarketOpen(crypto, new Date("2026-06-06T03:00:00.000Z"))).toBe(true);
  });
});

describe("markets.price_alert trigger", () => {
  const event: TriggerEvent = {
    userId: "user-1",
    triggerType: "markets.price_alert",
    eventId: "crossing-1",
    ref: {
      symbol: "^NSEI",
      name: "NIFTY 50",
      price: 25921.8,
      currency: "INR",
      changePct: -3.2,
      at: "2026-06-01T05:00:00.000Z",
    },
    occurredAt: "2026-06-01T05:00:00.000Z",
  };

  it("hydrates the quote snapshot without the network", async () => {
    await expect(priceAlertTrigger.hydrate(event, {} as never)).resolves.toEqual({
      symbol: "^NSEI",
      name: "NIFTY 50",
      price: 25921.8,
      currency: "INR",
      changePct: -3.2,
      at: "2026-06-01T05:00:00.000Z",
    });
  });

  it("matches the same instrument through aliases", () => {
    const config = priceAlertConfigSchema.parse({
      symbol: "NIFTY 50",
      condition: "change_pct_down",
      value: 3,
    });
    expect(priceAlertTrigger.matches!(config, event)).toBe(true);

    const other = priceAlertConfigSchema.parse({
      symbol: "AAPL",
      condition: "above",
      value: 1,
    });
    expect(priceAlertTrigger.matches!(other, event)).toBe(false);
  });

  it("rejects unknown symbols and missing thresholds", () => {
    expect(
      priceAlertConfigSchema.safeParse({
        symbol: "!!!",
        condition: "above",
        value: 1,
      }).success,
    ).toBe(false);
    expect(
      priceAlertConfigSchema.safeParse({ symbol: "bitcoin", condition: "above" })
        .success,
    ).toBe(false);
    expect(
      priceAlertConfigSchema.safeParse({
        symbol: "bitcoin",
        condition: "above",
        value: 0,
      }).success,
    ).toBe(false);
  });
});

describe("evaluateQuoteCondition", () => {
  it("compares prices for above/below", () => {
    expect(evaluateQuoteCondition("above", 100, { price: 101, changePct: 0 })).toBe(true);
    expect(evaluateQuoteCondition("above", 100, { price: 100, changePct: 0 })).toBe(false);
    expect(evaluateQuoteCondition("below", 100, { price: 99, changePct: 0 })).toBe(true);
    expect(evaluateQuoteCondition("below", 100, { price: 100, changePct: 0 })).toBe(false);
  });

  it("compares the percentage change, including 'down 3%'", () => {
    expect(
      evaluateQuoteCondition("change_pct_up", 3, { price: 1, changePct: 3.1 }),
    ).toBe(true);
    expect(
      evaluateQuoteCondition("change_pct_up", 3, { price: 1, changePct: 2.9 }),
    ).toBe(false);
    expect(
      evaluateQuoteCondition("change_pct_down", 3, { price: 1, changePct: -3.1 }),
    ).toBe(true);
    expect(
      evaluateQuoteCondition("change_pct_down", 3, { price: 1, changePct: -2.9 }),
    ).toBe(false);
    // A negative value still means "down by at least 3%".
    expect(
      evaluateQuoteCondition("change_pct_down", -3, { price: 1, changePct: -4 }),
    ).toBe(true);
  });
});
