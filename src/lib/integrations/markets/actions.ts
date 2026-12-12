/**
 * `markets.quote`: read-only quote for digests ("every morning push me Nifty
 * and Bitcoin"). No side effect, no trading.
 *
 * The returned quote is cached for five minutes by the shared market service,
 * so a digest that asks for several symbols does not hammer the public sources.
 */
import { z } from "zod";

import type { ActionDef, FieldSpec } from "@/lib/workflow/types";

import {
  defaultMarketService,
  type MarketService,
} from "./providers";

export const quoteInputSchema = z.object({
  symbol: z
    .string()
    .min(1)
    .max(60)
    .describe(
      'Instrument symbol, e.g. "^NSEI" (Nifty 50), "RELIANCE.NS", "AAPL" or "bitcoin" (literal)',
    ),
});

export type QuoteInput = z.infer<typeof quoteInputSchema>;

export type QuoteOutput = {
  price: number;
  currency: string;
  changePct: number;
  name: string;
  at: string;
};

const quoteInputFields: FieldSpec[] = [
  {
    name: "symbol",
    type: "string",
    description:
      'Instrument symbol: "^NSEI" (Nifty 50), "^BSESN" (Sensex), "RELIANCE.NS", "AAPL", or "bitcoin". Literal only.',
    required: true,
    literalOnly: true,
  },
];

const quoteOutputFields: FieldSpec[] = [
  {
    name: "price",
    type: "number",
    description: "Latest quote price.",
    required: true,
  },
  {
    name: "currency",
    type: "string",
    description: "Quote currency, e.g. INR or USD.",
    required: true,
  },
  {
    name: "changePct",
    type: "number",
    description: "Day / 24-hour percentage change.",
    required: true,
  },
  {
    name: "name",
    type: "string",
    description: "Instrument name from the data provider (third-party text).",
    required: true,
    untrusted: true,
  },
  {
    name: "at",
    type: "datetime",
    description: "Quote timestamp (ISO 8601).",
    required: true,
  },
];

function formatPrice(price: number): string {
  return Number(price.toFixed(2)).toLocaleString("en-IN");
}

/** Build the action against a specific service (tests inject a fake). */
export function createQuoteAction(
  service: MarketService = defaultMarketService,
): ActionDef<QuoteInput, QuoteOutput> {
  return {
    type: "markets.quote",
    title: "Get a market quote",
    description:
      "Read a stock, index or crypto quote without changing anything. Useful for morning digests. Quotes may be delayed ~15 minutes; there is no trading. Uses Yahoo Finance for stocks/indices and CoinGecko for crypto, cached for five minutes.",
    inputSchema: quoteInputSchema,
    inputFields: quoteInputFields,
    outputFields: quoteOutputFields,
    sideEffect: false,
    undoable: false,
    examples: [
      "every morning send me the Nifty 50 and Bitcoin prices",
      "include AAPL's price in my daily briefing",
    ],
    async execute(input) {
      const quote = await service.quote(input.symbol);
      const sign = quote.changePct >= 0 ? "+" : "";
      return {
        output: {
          price: quote.price,
          currency: quote.currency,
          changePct: quote.changePct,
          name: quote.name,
          at: quote.at,
        },
        summary: `${quote.name} is ${formatPrice(quote.price)} ${quote.currency} (${sign}${quote.changePct.toFixed(2)}%)`,
      };
    },
  };
}

export const quoteAction = createQuoteAction();

export const marketsActions: ActionDef[] = [quoteAction];
