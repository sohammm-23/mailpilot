/**
 * Shared market vocabulary: instruments, symbol normalization, market hours and
 * price-alert conditions.
 *
 * Everything here is pure and deterministic so it can be tested without the
 * network. Provider HTTP calls live in `providers.ts`; the scanner lives in
 * `src/worker/jobs/markets-scan.ts`.
 *
 * A "symbol" is whatever the user typed. `normalizeSymbol` turns it into a
 * provider + provider id:
 *
 *   ^NSEI, NIFTY, NIFTY 50   → Yahoo Finance index symbol ^NSEI
 *   RELIANCE.NS              → Yahoo Finance ^NSEI-style equity symbol
 *   AAPL                     → Yahoo Finance US equity symbol
 *   bitcoin, BTC             → CoinGecko coin id "bitcoin"
 *   crypto:some-coin-id      → CoinGecko coin id (explicit escape hatch)
 *
 * Equity symbols are uppercased; CoinGecko ids stay lowercase. Anything that is
 * not a recognized crypto id/alias is treated as an equity symbol, so users must
 * write `.NS`/`.BO` for Indian stocks.
 */

export type MarketKind = "crypto" | "equity";

export type MarketProviderId = "yahoo" | "coingecko";

export type MarketInstrument = {
  kind: MarketKind;
  provider: MarketProviderId;
  /** Symbol the provider expects, e.g. "^NSEI", "RELIANCE.NS", "bitcoin". */
  providerId: string;
  /** Symbol returned in trigger/action outputs, e.g. "^NSEI" or "bitcoin". */
  displaySymbol: string;
};

export type MarketQuote = {
  symbol: string;
  name: string;
  price: number;
  currency: string;
  /** Percentage change over the provider's default window (day / 24h). */
  changePct: number;
  /** ISO 8601 timestamp of the quote. */
  at: string;
  kind: MarketKind;
};

export type QuoteCondition =
  | "above"
  | "below"
  | "change_pct_up"
  | "change_pct_down";

/** Quotes are cached for five minutes (all public sources are rate-limited). */
export const MARKET_CACHE_TTL_MS = 5 * 60 * 1000;

// ---------------------------------------------------------------------------
// Symbol normalization
// ---------------------------------------------------------------------------

/** CoinGecko ids supported out of the box (plus aliases below). */
const CRYPTO_IDS = new Set([
  "bitcoin",
  "ethereum",
  "tether",
  "binancecoin",
  "solana",
  "ripple",
  "usd-coin",
  "cardano",
  "dogecoin",
  "tron",
  "polkadot",
  "chainlink",
  "litecoin",
  "avalanche-2",
  "matic-network",
  "shiba-inu",
  "uniswap",
  "stellar",
  "cosmos",
  "near",
  "aptos",
  "arbitrum",
  "optimism",
]);

/** Ticker/name aliases → CoinGecko id. */
const CRYPTO_ALIASES: Record<string, string> = {
  btc: "bitcoin",
  eth: "ethereum",
  usdt: "tether",
  bnb: "binancecoin",
  sol: "solana",
  xrp: "ripple",
  usdc: "usd-coin",
  ada: "cardano",
  doge: "dogecoin",
  trx: "tron",
  dot: "polkadot",
  link: "chainlink",
  ltc: "litecoin",
  avax: "avalanche-2",
  matic: "matic-network",
  shib: "shiba-inu",
  uni: "uniswap",
  xlm: "stellar",
  atom: "cosmos",
  apt: "aptos",
  arb: "arbitrum",
  op: "optimism",
};

/** Friendly index names → Yahoo Finance symbols. Keys are space/punctuation-free. */
const INDEX_ALIASES: Record<string, string> = {
  nifty: "^NSEI",
  nifty50: "^NSEI",
  niftyfifty: "^NSEI",
  sensex: "^BSESN",
  bsessensex: "^BSESN",
  banknifty: "^NSEBANK",
  niftybank: "^NSEBANK",
  dow: "^DJI",
  dowjones: "^DJI",
  sp500: "^GSPC",
  sandp500: "^GSPC",
  nasdaq: "^IXIC",
  nasdaqcomposite: "^IXIC",
};

const EXCHANGE_PREFIX = /^(nse|bse):(.+)$/i;

function compactSymbol(value: string): string {
  return value.toLowerCase().replace(/[\s_-]+/g, "");
}

/**
 * Turn a user-typed symbol into a provider instrument.
 *
 * Throws a user-facing `Error` for an empty or malformed symbol. Never throws
 * on a *valid-looking* equity ticker just because the provider may not know it;
 * that failure happens at quote time.
 */
export function normalizeSymbol(raw: string): MarketInstrument {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error("A market symbol is required.");

  const lower = trimmed.toLowerCase();
  const compact = compactSymbol(trimmed);

  if (lower.startsWith("crypto:")) {
    const id = lower.slice("crypto:".length).trim();
    if (!id) throw new Error('Use "crypto:<coin id>", e.g. "crypto:bitcoin".');
    return cryptoInstrument(id);
  }

  const cryptoId =
    CRYPTO_ALIASES[lower] ??
    CRYPTO_ALIASES[compact] ??
    (CRYPTO_IDS.has(lower) ? lower : undefined);
  if (cryptoId) return cryptoInstrument(cryptoId);

  const index = INDEX_ALIASES[compact] ?? INDEX_ALIASES[lower];
  if (index) return equityInstrument(index);

  const exchange = EXCHANGE_PREFIX.exec(trimmed);
  if (exchange) {
    const ticker = exchange[2]!.trim().toUpperCase();
    if (!ticker) throw new Error(`"${raw}" is missing a ticker after the exchange.`);
    return equityInstrument(ticker + (exchange[1]!.toUpperCase() === "NSE" ? ".NS" : ".BO"));
  }

  const upper = trimmed.toUpperCase();
  if (!/^[A-Z0-9&.^=-]+$/.test(upper)) {
    throw new Error(
      `"${raw}" is not a supported market symbol. Use an index like ^NSEI, a stock like RELIANCE.NS or AAPL, or a coin like bitcoin.`,
    );
  }
  return equityInstrument(upper);
}

function cryptoInstrument(providerId: string): MarketInstrument {
  return {
    kind: "crypto",
    provider: "coingecko",
    providerId,
    displaySymbol: providerId,
  };
}

function equityInstrument(providerId: string): MarketInstrument {
  return {
    kind: "equity",
    provider: "yahoo",
    providerId,
    displaySymbol: providerId,
  };
}

/** True when two symbols mean the same provider instrument. */
export function sameInstrument(
  a: MarketInstrument,
  b: MarketInstrument,
): boolean {
  return a.provider === b.provider && a.providerId === b.providerId;
}

// ---------------------------------------------------------------------------
// Market hours
// ---------------------------------------------------------------------------

type MarketSession = {
  timeZone: string;
  /** Minutes after local midnight. */
  openMinutes: number;
  closeMinutes: number;
};

const INDIA_SESSION: MarketSession = {
  timeZone: "Asia/Kolkata",
  openMinutes: 9 * 60 + 15,
  closeMinutes: 15 * 60 + 30,
};

const US_SESSION: MarketSession = {
  timeZone: "America/New_York",
  openMinutes: 9 * 60 + 30,
  closeMinutes: 16 * 60,
};

/** Suffix / index → regular session. DST is handled by the IANA zone. */
const SESSIONS: Array<{ match: (id: string) => boolean; session: MarketSession }> = [
  {
    match: (id) =>
      id.endsWith(".NS") ||
      id.endsWith(".BO") ||
      id.startsWith("^NSE") ||
      id.startsWith("^BSE"),
    session: INDIA_SESSION,
  },
  {
    match: (id) => id.endsWith(".L") || id === "^FTSE",
    session: { timeZone: "Europe/London", openMinutes: 8 * 60, closeMinutes: 16 * 60 + 30 },
  },
  {
    match: (id) => id.endsWith(".DE") || id.endsWith(".F") || id === "^GDAXI",
    session: { timeZone: "Europe/Berlin", openMinutes: 9 * 60, closeMinutes: 17 * 60 + 30 },
  },
  {
    match: (id) => id.endsWith(".T") || id === "^N225",
    session: { timeZone: "Asia/Tokyo", openMinutes: 9 * 60, closeMinutes: 15 * 60 },
  },
  {
    match: (id) => id.endsWith(".HK") || id === "^HSI",
    session: { timeZone: "Asia/Hong_Kong", openMinutes: 9 * 60 + 30, closeMinutes: 16 * 60 },
  },
  {
    match: (id) => id.endsWith(".TO") || id.endsWith(".V") || id === "^GSPTSE",
    session: { timeZone: "America/Toronto", openMinutes: 9 * 60 + 30, closeMinutes: 16 * 60 },
  },
  {
    match: (id) => id.endsWith(".AX") || id === "^AXJO",
    session: { timeZone: "Australia/Sydney", openMinutes: 10 * 60, closeMinutes: 16 * 60 },
  },
  {
    match: (id) => id.endsWith(".SI") || id === "^STI",
    session: { timeZone: "Asia/Singapore", openMinutes: 9 * 60, closeMinutes: 17 * 60 },
  },
];

/** The exchange time zone for an equity instrument (crypto is 24/7). */
export function marketTimeZone(instrument: MarketInstrument): string {
  if (instrument.kind === "crypto") return "UTC";
  return sessionFor(instrument).timeZone;
}

/**
 * Regular session for an equity instrument. Unknown exchanges fall back to US
 * hours, which is a documented limitation rather than a guarantee.
 */
function sessionFor(instrument: MarketInstrument): MarketSession {
  const id = instrument.providerId;
  return SESSIONS.find((entry) => entry.match(id))?.session ?? US_SESSION;
}

type ZonedClock = { weekday: string; minutes: number };

function zonedClock(now: Date, timeZone: string): ZonedClock {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);

  const values = new Map(parts.map((part) => [part.type, part.value]));
  return {
    weekday: values.get("weekday") ?? "Mon",
    minutes:
      Number(values.get("hour") ?? "0") * 60 +
      Number(values.get("minute") ?? "0"),
  };
}

/**
 * True when the instrument's exchange is in its regular session (or always for
 * crypto). Public holidays and early closes are not modelled — the scanner just
 * sees an unchanged quote on those days.
 */
export function isMarketOpen(instrument: MarketInstrument, now: Date): boolean {
  if (instrument.kind === "crypto") return true;

  const session = sessionFor(instrument);
  const { weekday, minutes } = zonedClock(now, session.timeZone);
  if (weekday === "Sat" || weekday === "Sun") return false;

  return minutes >= session.openMinutes && minutes < session.closeMinutes;
}

// ---------------------------------------------------------------------------
// Alert conditions
// ---------------------------------------------------------------------------

/** Whether a quote currently satisfies a price-alert condition. */
export function evaluateQuoteCondition(
  condition: QuoteCondition,
  value: number,
  quote: Pick<MarketQuote, "price" | "changePct">,
): boolean {
  switch (condition) {
    case "above":
      return quote.price > value;
    case "below":
      return quote.price < value;
    case "change_pct_up":
      return quote.changePct >= value;
    case "change_pct_down":
      return quote.changePct <= -Math.abs(value);
  }
}
