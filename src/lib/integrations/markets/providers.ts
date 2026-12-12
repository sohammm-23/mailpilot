/**
 * Market-data providers behind one small interface.
 *
 * Chosen public, no-key sources (see the integration's limitations too):
 *
 * - Stocks & indices: Yahoo Finance's public chart endpoint
 *   `https://query1.finance.yahoo.com/v8/finance/chart/<symbol>`.
 *   Undocumented and unofficial — it may change, throttle or require a crumb
 *   at any time, and quotes may be delayed ~15 minutes. No API key.
 * - Crypto: CoinGecko's keyless public API
 *   `https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=<id>`.
 *   Keyless calls share an IP rate pool of roughly 5 calls/minute and require
 *   the attribution "Data provided by CoinGecko". A free Demo key (100 calls /
 *   min) or a paid key can be plugged in later without changing callers.
 *
 * Both fetches go through `@/lib/feeds/fetch`, which enforces the SSRF guard
 * (https only, resolved private/loopback hosts blocked, redirects re-validated,
 * response size and timeout caps). A keyed provider (Alpha Vantage, Finnhub,
 * Twelve Data) can implement `MarketProvider` and be registered in
 * `defaultProviders`; callers only depend on `MarketService.quote`.
 */
import { fetchFeed } from "@/lib/feeds/fetch";

import {
  type MarketInstrument,
  type MarketProviderId,
  MARKET_CACHE_TTL_MS,
  type MarketQuote,
  normalizeSymbol,
} from "./shared";

export class MarketDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MarketDataError";
  }
}

// ---------------------------------------------------------------------------
// Safe fetching
// ---------------------------------------------------------------------------

export type MarketJsonFetcher = (url: string) => Promise<unknown>;

/** Fetch JSON through the SSRF-safe feed fetcher (no direct `fetch`). */
export async function fetchJsonWithSafeFetcher(url: string): Promise<unknown> {
  let response;
  try {
    response = await fetchFeed(url);
  } catch (error) {
    throw new MarketDataError(
      `Could not reach the market data source: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  if (response.notModified || response.body === null) {
    throw new MarketDataError("The market data source returned no content.");
  }

  try {
    return JSON.parse(response.body);
  } catch {
    throw new MarketDataError("The market data source did not return JSON.");
  }
}

// ---------------------------------------------------------------------------
// Provider interface
// ---------------------------------------------------------------------------

export type MarketProviderDeps = {
  fetchJson: MarketJsonFetcher;
  now: () => Date;
};

export interface MarketProvider {
  id: MarketProviderId;
  /** Human-readable source name for summaries/logs. */
  title: string;
  supports(instrument: MarketInstrument): boolean;
  quote(
    instrument: MarketInstrument,
    deps: MarketProviderDeps,
  ): Promise<MarketQuote>;
}

// ---------------------------------------------------------------------------
// Yahoo Finance (stocks & indices)
// ---------------------------------------------------------------------------

export const YAHOO_CHART_BASE =
  "https://query1.finance.yahoo.com/v8/finance/chart";

export function yahooChartUrl(symbol: string): string {
  return `${YAHOO_CHART_BASE}/${encodeURIComponent(symbol)}?interval=1d&range=1d`;
}

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function isoFromSeconds(value: number | null, fallback: () => Date): string {
  if (value === null) return fallback().toISOString();
  const date = new Date(value * 1000);
  return Number.isNaN(date.getTime())
    ? fallback().toISOString()
    : date.toISOString();
}

/** Parse the subset of Yahoo's chart response mailpilot uses. */
export function parseYahooChart(
  json: unknown,
  instrument: MarketInstrument,
  now: () => Date = () => new Date(),
): MarketQuote {
  const chart = asRecord(asRecord(json)?.chart);
  const results = chart?.result;
  const result = Array.isArray(results) ? asRecord(results[0]) : null;
  const meta = asRecord(result?.meta);

  if (!meta) {
    const error = asRecord(chart?.error);
    const description =
      asString(error?.description) ?? asString(error?.code) ?? "unknown error";
    throw new MarketDataError(`Yahoo Finance returned no quote (${description}).`);
  }

  const price = asNumber(meta.regularMarketPrice);
  if (price === null) {
    throw new MarketDataError(
      `Yahoo Finance did not return a price for ${instrument.displaySymbol}.`,
    );
  }

  const previous = asNumber(meta.chartPreviousClose) ?? asNumber(meta.previousClose);
  const providerChange = asNumber(meta.regularMarketChangePercent);
  const changePct =
    providerChange ??
    (previous !== null && previous !== 0 ? ((price - previous) / previous) * 100 : 0);

  return {
    symbol: instrument.displaySymbol,
    name:
      asString(meta.shortName) ??
      asString(meta.longName) ??
      asString(meta.symbol) ??
      instrument.displaySymbol,
    price,
    currency: asString(meta.currency) ?? "USD",
    changePct,
    at: isoFromSeconds(asNumber(meta.regularMarketTime), now),
    kind: instrument.kind,
  };
}

export const yahooProvider: MarketProvider = {
  id: "yahoo",
  title: "Yahoo Finance",
  supports: (instrument) => instrument.provider === "yahoo",
  async quote(instrument, deps) {
    const json = await deps.fetchJson(yahooChartUrl(instrument.providerId));
    return parseYahooChart(json, instrument, deps.now);
  },
};

// ---------------------------------------------------------------------------
// CoinGecko (crypto)
// ---------------------------------------------------------------------------

export const COINGECKO_MARKETS_BASE =
  "https://api.coingecko.com/api/v3/coins/markets";

export function coinGeckoMarketsUrl(id: string): string {
  return `${COINGECKO_MARKETS_BASE}?vs_currency=usd&ids=${encodeURIComponent(id)}`;
}

/** Parse CoinGecko's `/coins/markets` response (an array with one row). */
export function parseCoinGeckoMarkets(
  json: unknown,
  instrument: MarketInstrument,
  now: () => Date = () => new Date(),
): MarketQuote {
  const rows = Array.isArray(json) ? json : [];
  const row = asRecord(rows[0]);
  if (!row) {
    throw new MarketDataError(
      `CoinGecko returned no quote for "${instrument.providerId}".`,
    );
  }

  const price = asNumber(row.current_price);
  if (price === null) {
    throw new MarketDataError(
      `CoinGecko did not return a price for "${instrument.providerId}".`,
    );
  }

  const lastUpdated = asString(row.last_updated);
  const parsed = lastUpdated ? Date.parse(lastUpdated) : Number.NaN;

  return {
    symbol: instrument.displaySymbol,
    name: asString(row.name) ?? instrument.providerId,
    price,
    currency: "USD",
    changePct: asNumber(row.price_change_percentage_24h) ?? 0,
    at: Number.isNaN(parsed)
      ? now().toISOString()
      : new Date(parsed).toISOString(),
    kind: instrument.kind,
  };
}

export const coinGeckoProvider: MarketProvider = {
  id: "coingecko",
  title: "CoinGecko",
  supports: (instrument) => instrument.provider === "coingecko",
  async quote(instrument, deps) {
    const json = await deps.fetchJson(
      coinGeckoMarketsUrl(instrument.providerId),
    );
    return parseCoinGeckoMarkets(json, instrument, deps.now);
  },
};

/** Registry — add a keyed provider here to make it selectable later. */
export const defaultProviders: Record<MarketProviderId, MarketProvider> = {
  yahoo: yahooProvider,
  coingecko: coinGeckoProvider,
};

// ---------------------------------------------------------------------------
// Cached service
// ---------------------------------------------------------------------------

export type MarketServiceDeps = {
  fetchJson?: MarketJsonFetcher;
  now?: () => Date;
  cacheTtlMs?: number;
};

export type MarketService = {
  /** Normalize a user symbol and return its quote (cached for 5 minutes). */
  quote(symbol: string): Promise<MarketQuote>;
  quoteInstrument(instrument: MarketInstrument): Promise<MarketQuote>;
  clearCache(): void;
};

type CacheEntry = { expiresAt: number; quote: MarketQuote };

export function createMarketService(deps: MarketServiceDeps = {}): MarketService {
  const fetchJson = deps.fetchJson ?? fetchJsonWithSafeFetcher;
  const now = deps.now ?? (() => new Date());
  const ttlMs = deps.cacheTtlMs ?? MARKET_CACHE_TTL_MS;
  const cache = new Map<string, CacheEntry>();

  async function quoteInstrument(instrument: MarketInstrument): Promise<MarketQuote> {
    const key = `${instrument.provider}:${instrument.providerId}`;
    const current = now().getTime();
    const cached = cache.get(key);
    if (cached && cached.expiresAt > current) return cached.quote;

    const provider = defaultProviders[instrument.provider];
    if (!provider.supports(instrument)) {
      throw new MarketDataError(
        `No market data provider is configured for ${instrument.displaySymbol}.`,
      );
    }

    const quote = await provider.quote(instrument, { fetchJson, now });
    cache.set(key, { expiresAt: current + ttlMs, quote });
    return quote;
  }

  return {
    quote: (symbol) => quoteInstrument(normalizeSymbol(symbol)),
    quoteInstrument,
    clearCache: () => cache.clear(),
  };
}

/** Process-wide cache shared by the scanner and the quote action. */
export const defaultMarketService = createMarketService();
