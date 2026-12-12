import { describe, expect, it, vi } from "vitest";

import { createQuoteAction } from "./actions";
import {
  coinGeckoMarketsUrl,
  createMarketService,
  fetchJsonWithSafeFetcher,
  MarketDataError,
  type MarketJsonFetcher,
  type MarketService,
  parseCoinGeckoMarkets,
  parseYahooChart,
  yahooChartUrl,
} from "./providers";
import { normalizeSymbol, type MarketQuote } from "./shared";

const YAHOO_FIXTURE = {
  chart: {
    result: [
      {
        meta: {
          currency: "INR",
          symbol: "^NSEI",
          exchangeName: "NSI",
          regularMarketTime: 1796983861,
          regularMarketPrice: 25921.8,
          regularMarketChangePercent: -0.16,
          chartPreviousClose: 25719.4,
          shortName: "NIFTY 50",
          longName: "NIFTY 50",
        },
      },
    ],
    error: null,
  },
};

const COINGECKO_FIXTURE = [
  {
    id: "bitcoin",
    symbol: "btc",
    name: "Bitcoin",
    current_price: 47661,
    price_change_percentage_24h: 2.08926,
    last_updated: "2026-12-12T12:51:52.000Z",
  },
];

const NOW = new Date("2026-12-12T12:55:00.000Z");

describe("Yahoo Finance parsing", () => {
  it("parses the chart meta into a quote", () => {
    const instrument = normalizeSymbol("^NSEI");
    const quote = parseYahooChart(YAHOO_FIXTURE, instrument, () => NOW);

    expect(quote).toEqual({
      symbol: "^NSEI",
      name: "NIFTY 50",
      price: 25921.8,
      currency: "INR",
      changePct: -0.16,
      at: new Date(1796983861 * 1000).toISOString(),
      kind: "equity",
    });
  });

  it("falls back to previous close when change percent is absent", () => {
    const fixture = {
      chart: {
        result: [
          {
            meta: {
              regularMarketPrice: 110,
              chartPreviousClose: 100,
              regularMarketTime: 1796983861,
              shortName: "Test Corp",
              currency: "USD",
            },
          },
        ],
      },
    };
    const quote = parseYahooChart(fixture, normalizeSymbol("TEST"), () => NOW);
    expect(quote.changePct).toBeCloseTo(10);
  });

  it("throws a clear MarketDataError for an error response", () => {
    const fixture = {
      chart: {
        result: null,
        error: { code: "Not Found", description: "No data found, symbol may be delisted" },
      },
    };
    expect(() =>
      parseYahooChart(fixture, normalizeSymbol("NOPE.NS"), () => NOW),
    ).toThrow(/No data found/);
  });

  it("builds the public chart URL with an encoded symbol", () => {
    expect(yahooChartUrl("^NSEI")).toBe(
      "https://query1.finance.yahoo.com/v8/finance/chart/%5ENSEI?interval=1d&range=1d",
    );
    expect(yahooChartUrl("RELIANCE.NS")).toContain("RELIANCE.NS");
  });
});

describe("CoinGecko parsing", () => {
  it("parses a markets row into a quote", () => {
    const quote = parseCoinGeckoMarkets(
      COINGECKO_FIXTURE,
      normalizeSymbol("bitcoin"),
      () => NOW,
    );

    expect(quote).toEqual({
      symbol: "bitcoin",
      name: "Bitcoin",
      price: 47661,
      currency: "USD",
      changePct: 2.08926,
      at: "2026-12-12T12:51:52.000Z",
      kind: "crypto",
    });
  });

  it("throws for an unknown coin", () => {
    expect(() =>
      parseCoinGeckoMarkets([], normalizeSymbol("bitcoin"), () => NOW),
    ).toThrow(MarketDataError);
  });

  it("builds the keyless markets URL", () => {
    expect(coinGeckoMarketsUrl("bitcoin")).toBe(
      "https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=bitcoin",
    );
  });
});

describe("market service", () => {
  it("routes each instrument to its provider and caches for five minutes", async () => {
    let clock = NOW;
    const fetchJson = vi.fn<MarketJsonFetcher>(async (url) => {
      if (url.includes("yahoo")) return YAHOO_FIXTURE;
      return COINGECKO_FIXTURE;
    });
    const service = createMarketService({ fetchJson, now: () => clock });

    const nifty = await service.quote("NIFTY 50");
    expect(nifty.symbol).toBe("^NSEI");
    expect(fetchJson).toHaveBeenCalledWith(yahooChartUrl("^NSEI"));

    const bitcoin = await service.quote("BTC");
    expect(bitcoin.name).toBe("Bitcoin");
    expect(fetchJson).toHaveBeenCalledWith(coinGeckoMarketsUrl("bitcoin"));
    expect(fetchJson).toHaveBeenCalledTimes(2);

    // Cached: a second call inside five minutes does not hit the network.
    await service.quote("^NSEI");
    await service.quote("bitcoin");
    expect(fetchJson).toHaveBeenCalledTimes(2);

    // Just before the TTL it is still cached; after it, refetched.
    clock = new Date(NOW.getTime() + 4 * 60_000);
    await service.quote("bitcoin");
    expect(fetchJson).toHaveBeenCalledTimes(2);

    clock = new Date(NOW.getTime() + 5 * 60_000 + 1);
    await service.quote("bitcoin");
    expect(fetchJson).toHaveBeenCalledTimes(3);
  });

  it("propagates provider errors and does not cache them", async () => {
    let failures = 1;
    const fetchJson = vi.fn<MarketJsonFetcher>(async () => {
      if (failures > 0) {
        failures -= 1;
        throw new MarketDataError("boom");
      }
      return COINGECKO_FIXTURE;
    });
    const service = createMarketService({ fetchJson, now: () => NOW });

    await expect(service.quote("bitcoin")).rejects.toThrow(/boom/);
    await expect(service.quote("bitcoin")).resolves.toMatchObject({
      price: 47661,
    });
  });
});

describe("SSRF guard reuse", () => {
  it("refuses cleartext and private hosts through the shared safe fetcher", async () => {
    await expect(fetchJsonWithSafeFetcher("http://example.com/quote")).rejects.toThrow(
      /https/,
    );
    await expect(fetchJsonWithSafeFetcher("https://127.0.0.1/quote")).rejects.toThrow(
      /private|loopback|not allowed/i,
    );
    await expect(fetchJsonWithSafeFetcher("https://localhost/quote")).rejects.toThrow(
      /private|loopback|not allowed/i,
    );
  });
});

describe("markets.quote action", () => {
  function fakeService(quote: MarketQuote): MarketService {
    return {
      quote: vi.fn(async () => quote),
      quoteInstrument: vi.fn(async () => quote),
      clearCache: vi.fn(),
    };
  }

  it("returns the five public output fields", async () => {
    const quote: MarketQuote = {
      symbol: "^NSEI",
      name: "NIFTY 50",
      price: 25921.8,
      currency: "INR",
      changePct: -0.16,
      at: "2026-12-12T12:51:00.000Z",
      kind: "equity",
    };
    const action = createQuoteAction(fakeService(quote));
    const result = await action.execute({ symbol: "^NSEI" }, {} as never);

    expect(result.output).toEqual({
      price: 25921.8,
      currency: "INR",
      changePct: -0.16,
      name: "NIFTY 50",
      at: "2026-12-12T12:51:00.000Z",
    });
    expect(result.summary).toContain("NIFTY 50");
    expect(result.summary).toContain("INR");
    expect(action.sideEffect).toBe(false);
  });
});
