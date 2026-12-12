/**
 * `markets.price_alert`: fires when a watched instrument crosses a threshold.
 *
 * The event is produced by `src/worker/jobs/markets-scan.ts` every 5 minutes
 * while the instrument's market is open (crypto is 24/7). The scanner owns the
 * "fires once per crossing, re-arms after the condition is false again" logic
 * and stores it in `scan_state`; `hydrate` only reads the small quote snapshot
 * the scanner put in `event.ref` (no network at run time).
 */
import { z } from "zod";

import type {
  FieldSpec,
  TriggerDef,
  TriggerEvent,
} from "@/lib/workflow/types";

import { normalizeSymbol, sameInstrument } from "./shared";

export const PRICE_ALERT_CONDITIONS = [
  "above",
  "below",
  "change_pct_up",
  "change_pct_down",
] as const;

export const priceAlertConditionSchema = z.enum(PRICE_ALERT_CONDITIONS);

export type PriceAlertCondition = z.infer<typeof priceAlertConditionSchema>;

export const priceAlertConfigSchema = z
  .object({
    symbol: z
      .string()
      .min(1)
      .max(60)
      .describe(
        'Instrument symbol, e.g. "^NSEI" (Nifty 50), "RELIANCE.NS", "AAPL" or "bitcoin" (literal)',
      ),
    condition: priceAlertConditionSchema.describe(
      "above/below compare the price; change_pct_up/down compare the day's percentage change",
    ),
    value: z
      .number()
      .finite()
      .positive()
      .describe(
        "Threshold: a price for above/below, or a percentage for change_pct_up/down",
      ),
  })
  .superRefine((config, ctx) => {
    try {
      normalizeSymbol(config.symbol);
    } catch (error) {
      ctx.addIssue({
        code: "custom",
        path: ["symbol"],
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });

export type PriceAlertConfig = z.infer<typeof priceAlertConfigSchema>;

const priceAlertConfigFields: FieldSpec[] = [
  {
    name: "symbol",
    type: "string",
    description:
      'Instrument symbol: "^NSEI" (Nifty 50), "^BSESN" (Sensex), "RELIANCE.NS", "AAPL", or "bitcoin". Literal only.',
    required: true,
    literalOnly: true,
  },
  {
    name: "condition",
    type: "string",
    description:
      "above/below compare the price; change_pct_up/change_pct_down compare the day's percentage change.",
    required: true,
    enum: [...PRICE_ALERT_CONDITIONS],
  },
  {
    name: "value",
    type: "number",
    description:
      "Threshold: a price for above/below, or a percentage (e.g. 3 = 3%) for change_pct_up/down.",
    required: true,
  },
];

export const PRICE_ALERT_OUTPUT_FIELDS: FieldSpec[] = [
  {
    name: "symbol",
    type: "string",
    description: "Instrument symbol that crossed, e.g. ^NSEI or bitcoin.",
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
    name: "price",
    type: "number",
    description: "Quote price at the moment of the crossing.",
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
    name: "at",
    type: "datetime",
    description: "Quote timestamp (ISO 8601).",
    required: true,
  },
];

export type PriceAlertOutput = {
  symbol: string;
  name: string;
  price: number;
  currency: string;
  changePct: number;
  at: string;
};

function refString(event: TriggerEvent, key: string): string {
  const value = event.ref[key];
  return typeof value === "string" ? value : "";
}

function refNumber(event: TriggerEvent, key: string): number {
  const value = event.ref[key];
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** Symbol equality after normalization; used as the dispatch-time prefilter. */
export function sameConfigSymbol(
  config: PriceAlertConfig,
  symbol: string,
): boolean {
  try {
    return sameInstrument(normalizeSymbol(config.symbol), normalizeSymbol(symbol));
  } catch {
    return false;
  }
}

export const priceAlertTrigger: TriggerDef<
  PriceAlertConfig,
  PriceAlertOutput
> = {
  type: "markets.price_alert",
  title: "Market price alert",
  description:
    'Starts when a stock, index or crypto price crosses a threshold. Checks run every 5 minutes during the instrument\'s market hours (crypto 24/7), and alert once per crossing; they re-arm after the condition is false again. Examples: Nifty 50 falls 3% in a day ("^NSEI", change_pct_down, 3), Bitcoin rises above $100,000 ("bitcoin", above, 100000).',
  configSchema: priceAlertConfigSchema,
  configFields: priceAlertConfigFields,
  outputFields: PRICE_ALERT_OUTPUT_FIELDS,
  examples: [
    "when Nifty 50 falls more than 3% in a day, alert me",
    "when Bitcoin rises above $100,000, notify me",
    "when RELIANCE.NS drops below ₹1200, tell me",
  ],
  matches(config, event) {
    return sameConfigSymbol(config, refString(event, "symbol"));
  },
  async hydrate(event) {
    return {
      symbol: refString(event, "symbol"),
      name: refString(event, "name"),
      price: refNumber(event, "price"),
      currency: refString(event, "currency") || "USD",
      changePct: refNumber(event, "changePct"),
      at: refString(event, "at") || event.occurredAt,
    };
  },
};

export const marketsTriggers: TriggerDef[] = [priceAlertTrigger];
