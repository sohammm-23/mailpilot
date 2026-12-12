import type { Integration } from "@/lib/workflow/types";

import { marketsActions } from "./actions";
import { marketsTriggers } from "./triggers";

/**
 * Markets integration (id `markets`, no account connection).
 *
 * Free, no-key public sources:
 * - Yahoo Finance's public chart endpoint for Indian/global stocks and indices
 *   (unofficial; delayed quotes; can throttle or change).
 * - CoinGecko's keyless public API for crypto (shared IP rate limit ~5/min;
 *   attribution "Data provided by CoinGecko").
 *
 * A keyed provider can be added later behind the same `MarketProvider`
 * interface (see `providers.ts`) without changing automations.
 */
export const marketsIntegration: Integration = {
  id: "markets",
  title: "Markets",
  description:
    "Watch stock indices, Indian/global stocks and cryptocurrencies, alert when a price crosses a threshold, and fetch quotes for morning digests. Uses free public data sources. No account needed.",
  connection: "none",
  triggers: marketsTriggers,
  actions: marketsActions,
  limitations: [
    "Quotes may be delayed ~15 min; no trading, orders or portfolio tracking",
    "Stocks and indices come from Yahoo Finance's public chart endpoint, which is unofficial and may change, throttle or break without notice; crypto comes from CoinGecko's keyless API (shared IP limit ~5 calls/min, attribution: Data provided by CoinGecko).",
    "Price alerts are checked every 5 minutes during the instrument's market hours (crypto 24/7), not tick-by-tick; a brief cross that reverses within one scan is missed.",
    "Exchange holidays and early closes are not modelled; an exchange without a known suffix/session falls back to US market hours.",
    "Indian stocks need a suffix such as RELIANCE.NS or RELIANCE.BO; the scanner does not guess an exchange.",
  ],
};
