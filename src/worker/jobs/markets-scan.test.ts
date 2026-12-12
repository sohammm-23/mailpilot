import { describe, expect, it, vi } from "vitest";

import type { MarketQuote } from "@/lib/integrations/markets/shared";
import type { JsonObject, TriggerEvent } from "@/lib/workflow/types";

import {
  alertStateKey,
  buildPriceAlertEvent,
  MARKETS_SCAN_CRON,
  MARKETS_SCAN_JOB,
  priceAlertEventId,
  scanMarkets,
  type AlertState,
  type MarketsScanAutomation,
  type MarketsScanDeps,
} from "./markets-scan";

const NSE_OPEN = new Date("2026-06-01T05:00:00.000Z"); // 10:30 IST Monday
const NSE_CLOSED = new Date("2026-06-01T03:00:00.000Z"); // 08:30 IST Monday

function automation(
  id: string,
  config: JsonObject,
  userId = "user-1",
): MarketsScanAutomation {
  return {
    id,
    userId,
    triggerType: "markets.price_alert",
    workflow: {
      version: 2,
      trigger: { type: "markets.price_alert", config },
      steps: [],
    },
  };
}

function quote(
  symbol: string,
  price: number,
  changePct = 0,
  name = "Test Instrument",
): MarketQuote {
  return {
    symbol,
    name,
    price,
    currency: symbol === "^NSEI" ? "INR" : "USD",
    changePct,
    at: "2026-06-01T05:00:00.000Z",
    kind: symbol === "bitcoin" ? "crypto" : "equity",
  };
}

type HarnessOptions = {
  automations?: MarketsScanAutomation[];
  quotes?: Record<string, MarketQuote>;
  states?: Array<{ userId: string; key: string; value: AlertState }>;
  quoteError?: Error;
  now?: Date;
};

function harness(options: HarnessOptions = {}) {
  const states = new Map<string, AlertState>();
  for (const entry of options.states ?? []) {
    states.set(`${entry.userId}:${entry.key}`, entry.value);
  }

  const quotes = options.quotes ?? {};
  const quote = vi.fn(async (symbol: string) => {
    if (options.quoteError) throw options.quoteError;
    const found = quotes[symbol];
    if (!found) throw new Error(`unexpected symbol ${symbol}`);
    return found;
  });
  const enqueueEvent = vi.fn<(event: TriggerEvent) => Promise<void>>(async () => {});
  const setAlertState = vi.fn(
    async (userId: string, key: string, value: AlertState) => {
      states.set(`${userId}:${key}`, value);
    },
  );
  const warn = vi.fn();

  const deps: MarketsScanDeps = {
    loadAutomations: async () => options.automations ?? [],
    quote,
    getAlertState: async (userId, key) =>
      states.get(`${userId}:${key}`) ?? null,
    setAlertState,
    enqueueEvent,
    now: () => options.now ?? NSE_OPEN,
    logger: { warn },
  };

  return { deps, states, quote, enqueueEvent, setAlertState, warn };
}

function stateOf(h: ReturnType<typeof harness>, automationId: string) {
  return h.states.get(`user-1:${alertStateKey(automationId)}`);
}

describe("markets-scan constants", () => {
  it("runs every five minutes", () => {
    expect(MARKETS_SCAN_JOB).toBe("markets-scan");
    expect(MARKETS_SCAN_CRON).toBe("*/5 * * * *");
    expect(alertStateKey("auto-1")).toBe("markets.alert:auto-1");
  });
});

describe("scanMarkets", () => {
  it("fires once per crossing and re-arms after the condition is false", async () => {
    const h = harness({
      automations: [
        automation("auto-1", { symbol: "^NSEI", condition: "above", value: 25000 }),
      ],
      quotes: { "^NSEI": quote("^NSEI", 26000, 1.2, "NIFTY 50") },
    });

    const first = await scanMarkets(h.deps);
    expect(first).toEqual({ automations: 1, instruments: 1, dispatched: 1 });
    expect(h.enqueueEvent).toHaveBeenCalledTimes(1);
    expect(stateOf(h, "auto-1")).toMatchObject({
      armed: false,
      lastPrice: 26000,
      lastFiredAt: NSE_OPEN.toISOString(),
    });

    const event = h.enqueueEvent.mock.calls[0]![0];
    expect(event).toMatchObject({
      userId: "user-1",
      triggerType: "markets.price_alert",
      occurredAt: "2026-06-01T05:00:00.000Z",
      ref: {
        symbol: "^NSEI",
        name: "NIFTY 50",
        price: 26000,
        currency: "INR",
        changePct: 1.2,
        at: "2026-06-01T05:00:00.000Z",
      },
    });
    expect(event.eventId).toBe(
      priceAlertEventId(
        "user-1",
        "auto-1",
        quote("^NSEI", 26000),
        NSE_OPEN.toISOString(),
      ),
    );

    // Still above the threshold: no second alert.
    const second = await scanMarkets(h.deps);
    expect(second.dispatched).toBe(0);
    expect(h.enqueueEvent).toHaveBeenCalledTimes(1);

    // Price falls back below: the alert re-arms without firing.
    h.deps.quote = vi.fn(async () => quote("^NSEI", 24000, -2, "NIFTY 50"));
    const third = await scanMarkets(h.deps);
    expect(third.dispatched).toBe(0);
    expect(stateOf(h, "auto-1")?.armed).toBe(true);

    // Crossing again fires a second alert.
    h.deps.quote = vi.fn(async () => quote("^NSEI", 25500, 0.5, "NIFTY 50"));
    const fourth = await scanMarkets(h.deps);
    expect(fourth.dispatched).toBe(1);
    expect(h.enqueueEvent).toHaveBeenCalledTimes(2);
  });

  it("does not fire on the first scan when the condition is already false", async () => {
    const h = harness({
      automations: [
        automation("auto-1", { symbol: "bitcoin", condition: "below", value: 10000 }),
      ],
      quotes: { bitcoin: quote("bitcoin", 47661, 2, "Bitcoin") },
    });

    const result = await scanMarkets(h.deps);

    expect(result.dispatched).toBe(0);
    expect(h.enqueueEvent).not.toHaveBeenCalled();
    expect(stateOf(h, "auto-1")).toMatchObject({
      armed: true,
      lastPrice: 47661,
    });
  });

  it("respects market hours and always polls crypto", async () => {
    const h = harness({
      now: NSE_CLOSED,
      automations: [
        automation("stock", {
          symbol: "RELIANCE.NS",
          condition: "above",
          value: 100,
        }),
        automation("crypto", {
          symbol: "bitcoin",
          condition: "above",
          value: 100,
        }),
      ],
      quotes: { bitcoin: quote("bitcoin", 47661) },
    });

    const result = await scanMarkets(h.deps);

    expect(h.quote).toHaveBeenCalledTimes(1);
    expect(h.quote).toHaveBeenCalledWith("bitcoin");
    expect(h.enqueueEvent).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ automations: 2, instruments: 1, dispatched: 1 });
  });

  it("fetches a shared instrument once but alerts each user separately", async () => {
    const h = harness({
      automations: [
        automation("auto-1", { symbol: "bitcoin", condition: "above", value: 100 }),
        automation(
          "auto-2",
          { symbol: "BTC", condition: "above", value: 100 },
          "user-2",
        ),
      ],
      quotes: { bitcoin: quote("bitcoin", 47661) },
    });

    const result = await scanMarkets(h.deps);

    expect(h.quote).toHaveBeenCalledTimes(1);
    expect(h.enqueueEvent).toHaveBeenCalledTimes(2);
    expect(result.dispatched).toBe(2);
    expect(h.enqueueEvent.mock.calls[0]![0].userId).toBe("user-1");
    expect(h.enqueueEvent.mock.calls[1]![0].userId).toBe("user-2");
  });

  it("re-arms a disarmed alert when the condition is false", async () => {
    const h = harness({
      automations: [
        automation("auto-1", { symbol: "bitcoin", condition: "above", value: 100 }),
      ],
      quotes: { bitcoin: quote("bitcoin", 50) },
      states: [
        {
          userId: "user-1",
          key: alertStateKey("auto-1"),
          value: {
            armed: false,
            lastPrice: 200,
            lastChangePct: 0,
            lastFiredAt: "2026-06-01T04:55:00.000Z",
            lastCheckedAt: "2026-06-01T04:55:00.000Z",
          },
        },
      ],
    });

    await scanMarkets(h.deps);

    expect(h.enqueueEvent).not.toHaveBeenCalled();
    expect(stateOf(h, "auto-1")?.armed).toBe(true);
  });

  it("continues when a quote fetch fails", async () => {
    const h = harness({
      automations: [
        automation("auto-1", { symbol: "bitcoin", condition: "above", value: 100 }),
      ],
      quoteError: new Error("429"),
    });

    const result = await scanMarkets(h.deps);

    expect(result.dispatched).toBe(0);
    expect(h.warn).toHaveBeenCalledWith(
      "could not fetch a market quote",
      expect.objectContaining({ automationId: "auto-1" }),
    );
    expect(h.setAlertState).not.toHaveBeenCalled();
  });

  it("skips invalid configs and malformed symbols", async () => {
    const h = harness({
      automations: [
        automation("broken-config", { symbol: "bitcoin" }),
        automation("broken-symbol", {
          symbol: "!!!",
          condition: "above",
          value: 1,
        }),
      ],
    });

    const result = await scanMarkets(h.deps);

    expect(result.dispatched).toBe(0);
    // The config schema itself rejects both (missing/conditionless and bad symbol).
    expect(h.warn).toHaveBeenCalledWith(
      "skipping a price alert with an invalid config",
      expect.objectContaining({ automationId: "broken-config" }),
    );
    expect(h.warn).toHaveBeenCalledWith(
      "skipping a price alert with an invalid config",
      expect.objectContaining({ automationId: "broken-symbol" }),
    );
    expect(h.quote).not.toHaveBeenCalled();
  });

  it("builds deterministic event ids", () => {
    const auto = automation("auto-1", {
      symbol: "^NSEI",
      condition: "above",
      value: 1,
    });
    const q = quote("^NSEI", 26000);
    const a = buildPriceAlertEvent(auto, q, NSE_OPEN.toISOString());
    const b = buildPriceAlertEvent(auto, q, NSE_OPEN.toISOString());
    const later = buildPriceAlertEvent(
      auto,
      q,
      new Date(NSE_OPEN.getTime() + 5 * 60_000).toISOString(),
    );
    expect(a.eventId).toBe(b.eventId);
    expect(a.eventId).not.toBe(later.eventId);
    expect(a.eventId).toMatch(/^[0-9a-f]{40}$/);
  });
});
