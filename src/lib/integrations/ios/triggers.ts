/**
 * iPhone Shortcuts triggers (connection `ios`).
 *
 * These do not poll anything: each event arrives through the webhook at
 * `POST /api/ios/event`, authenticated with a user's `mp_ios_…` token. The
 * `ref` payload is the short, validated body sent by the Shortcut, so `hydrate`
 * is CPU-only and never needs a network call.
 *
 * Text fields are third-party data (an SMS body, a shared page title, typed
 * input) and are marked `untrusted`. They can be read and summarised, but the
 * compiler must never let them choose where data is sent.
 */
import { z } from "zod";

import type {
  FieldSpec,
  TriggerDef,
  TriggerEvent,
} from "@/lib/workflow/types";

// ---------------------------------------------------------------------------
// Event ref helpers
// ---------------------------------------------------------------------------

function refString(event: TriggerEvent, key: string): string {
  const value = event.ref[key];
  return typeof value === "string" ? value : "";
}

function refBoolean(event: TriggerEvent, key: string): boolean {
  return event.ref[key] === true;
}

function includesCI(haystack: string, needle: string): boolean {
  return haystack.toLowerCase().includes(needle.trim().toLowerCase());
}

/** Empty filters mean "no constraint". */
function optionalString(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

// ---------------------------------------------------------------------------
// ios.message_received
// ---------------------------------------------------------------------------

export const messageReceivedConfigSchema = z.object({
  senderContains: z
    .string()
    .min(1)
    .optional()
    .describe("Sender name or number fragment, e.g. `HDFC` or `VM-HDFCBK`"),
  textContains: z
    .array(z.string().min(1))
    .max(20)
    .optional()
    .describe("Any of these phrases must appear in the message, e.g. [`debited`]"),
});

export type MessageReceivedConfig = z.infer<
  typeof messageReceivedConfigSchema
>;

export const messageReceivedConfigFields: FieldSpec[] = [
  {
    name: "senderContains",
    type: "string",
    description: "Sender name or number fragment (case-insensitive)",
  },
  {
    name: "textContains",
    type: "string[]",
    description: "Any one of these phrases must appear in the message",
  },
];

export const messageReceivedOutputFields: FieldSpec[] = [
  {
    name: "sender",
    type: "string",
    description: "Sender shown by the Messages automation",
    required: true,
  },
  {
    name: "text",
    type: "string",
    description: "Full SMS/iMessage body (untrusted third-party text)",
    required: true,
    untrusted: true,
  },
  {
    name: "receivedAt",
    type: "datetime",
    description: "When the message arrived (ISO 8601)",
    required: true,
  },
];

export const messageReceivedTrigger: TriggerDef<
  MessageReceivedConfig,
  { sender: string; text: string; receivedAt: string }
> = {
  type: "ios.message_received",
  title: "iPhone message received",
  description:
    "Starts when an iPhone Messages/SMS automation in Shortcuts forwards a message. Great for bank and UPI alerts: filter on `debited` and extract the amount and merchant.",
  configSchema: messageReceivedConfigSchema,
  configFields: messageReceivedConfigFields,
  outputFields: messageReceivedOutputFields,
  examples: [
    "when my bank SMS says money was debited, log the expense",
    "when I get an SMS containing OTP, show a notification",
  ],
  matches(config, event) {
    const sender = optionalString(config.senderContains);
    if (sender && !includesCI(refString(event, "sender"), sender)) return false;

    const needles = (config.textContains ?? [])
      .map((needle) => needle.trim())
      .filter(Boolean);
    if (needles.length > 0) {
      const text = refString(event, "text");
      if (!needles.some((needle) => includesCI(text, needle))) return false;
    }

    return true;
  },
  async hydrate(event) {
    return {
      sender: refString(event, "sender"),
      text: refString(event, "text"),
      receivedAt: refString(event, "receivedAt") || event.occurredAt,
    };
  },
};

// ---------------------------------------------------------------------------
// ios.app_opened / ios.app_closed
// ---------------------------------------------------------------------------

const appConfigSchema = z.object({
  app: z
    .string()
    .min(1)
    .max(100)
    .optional()
    .describe("App name fragment, e.g. `Instagram` (case-insensitive)"),
});

export type AppConfig = z.infer<typeof appConfigSchema>;

const appConfigFields: FieldSpec[] = [
  {
    name: "app",
    type: "string",
    description: "App name fragment (case-insensitive)",
  },
];

const appOutputFields: FieldSpec[] = [
  { name: "app", type: "string", description: "App name", required: true },
  {
    name: "at",
    type: "datetime",
    description: "When the event arrived (ISO 8601)",
    required: true,
  },
];

function appTrigger(
  type: "ios.app_opened" | "ios.app_closed",
  title: string,
  description: string,
  examples: string[],
): TriggerDef<AppConfig, { app: string; at: string }> {
  return {
    type,
    title,
    description,
    configSchema: appConfigSchema,
    configFields: appConfigFields,
    outputFields: appOutputFields,
    examples,
    matches(config, event) {
      const app = optionalString(config.app);
      return app ? includesCI(refString(event, "app"), app) : true;
    },
    async hydrate(event) {
      return { app: refString(event, "app"), at: event.occurredAt };
    },
  };
}

export const appOpenedTrigger = appTrigger(
  "ios.app_opened",
  "iPhone app opened",
  "Starts when an iPhone App automation in Shortcuts reports that an app was opened (optionally only for one app).",
  ["when I open Instagram, start a focus timer", "when I open my banking app, remind me to check the balance"],
);

export const appClosedTrigger = appTrigger(
  "ios.app_closed",
  "iPhone app closed",
  "Starts when an iPhone Shortcut reports that an app was closed (optionally only for one app).",
  ["when I close a game, show my to-do list", "when I close Slack, log my work session"],
);

// ---------------------------------------------------------------------------
// ios.arrived / ios.left
// ---------------------------------------------------------------------------

const placeConfigSchema = z.object({
  place: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe("Place name fragment, e.g. `Office` (case-insensitive)"),
});

export type PlaceConfig = z.infer<typeof placeConfigSchema>;

const placeConfigFields: FieldSpec[] = [
  {
    name: "place",
    type: "string",
    description: "Place name fragment (case-insensitive)",
  },
];

const placeOutputFields: FieldSpec[] = [
  { name: "place", type: "string", description: "Place name", required: true },
  {
    name: "at",
    type: "datetime",
    description: "When the event arrived (ISO 8601)",
    required: true,
  },
];

function placeTrigger(
  type: "ios.arrived" | "ios.left",
  title: string,
  description: string,
  examples: string[],
): TriggerDef<PlaceConfig, { place: string; at: string }> {
  return {
    type,
    title,
    description,
    configSchema: placeConfigSchema,
    configFields: placeConfigFields,
    outputFields: placeOutputFields,
    examples,
    matches(config, event) {
      const place = optionalString(config.place);
      return place ? includesCI(refString(event, "place"), place) : true;
    },
    async hydrate(event) {
      return { place: refString(event, "place"), at: event.occurredAt };
    },
  };
}

export const arrivedTrigger = placeTrigger(
  "ios.arrived",
  "Arrived at a place",
  "Starts when an iPhone Arrive automation in Shortcuts fires for a location (optionally only for one place).",
  ["when I arrive at the office, show my agenda", "when I arrive home, turn on focus mode reminders"],
);

export const leftTrigger = placeTrigger(
  "ios.left",
  "Left a place",
  "Starts when an iPhone Leave automation in Shortcuts fires for a location (optionally only for one place).",
  ["when I leave the office, log my commute start", "when I leave home, check traffic"],
);

// ---------------------------------------------------------------------------
// ios.shared
// ---------------------------------------------------------------------------

const sharedConfigSchema = z.object({});
export type SharedConfig = z.infer<typeof sharedConfigSchema>;

const sharedOutputFields: FieldSpec[] = [
  {
    name: "text",
    type: "string",
    description: "Shared text or page selection (untrusted third-party text)",
    untrusted: true,
  },
  {
    name: "url",
    type: "string",
    description: "Shared URL",
  },
  {
    name: "title",
    type: "string",
    description: "Shared page title (untrusted third-party text)",
    untrusted: true,
  },
  {
    name: "at",
    type: "datetime",
    description: "When the item was shared (ISO 8601)",
    required: true,
  },
];

export const sharedTrigger: TriggerDef<
  SharedConfig,
  { text: string; url: string; title: string; at: string }
> = {
  type: "ios.shared",
  title: "iPhone share sheet",
  description:
    "Starts when you share a page, text or link to a mailpilot Shortcut from the iOS share sheet. Receives text, URL and title; images and files are not supported yet.",
  configSchema: sharedConfigSchema,
  configFields: [],
  outputFields: sharedOutputFields,
  examples: [
    "when I share an article, summarise it and save the key points",
    "when I share a product link, add it to my wishlist",
  ],
  matches: () => true,
  async hydrate(event) {
    return {
      text: refString(event, "text"),
      url: refString(event, "url"),
      title: refString(event, "title"),
      at: event.occurredAt,
    };
  },
};

// ---------------------------------------------------------------------------
// ios.nfc
// ---------------------------------------------------------------------------

const nfcConfigSchema = z.object({
  tag: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe("NFC tag name or payload fragment (case-insensitive)"),
});

export type NfcConfig = z.infer<typeof nfcConfigSchema>;

const nfcConfigFields: FieldSpec[] = [
  {
    name: "tag",
    type: "string",
    description: "NFC tag name or payload fragment (case-insensitive)",
  },
];

export const nfcTrigger: TriggerDef<NfcConfig, { tag: string; at: string }> = {
  type: "ios.nfc",
  title: "iPhone NFC tag scanned",
  description:
    "Starts when an iPhone NFC automation in Shortcuts scans a tag (optionally only a named tag).",
  configSchema: nfcConfigSchema,
  configFields: nfcConfigFields,
  outputFields: [
    {
      name: "tag",
      type: "string",
      description: "Tag name/payload reported by the automation",
      required: true,
    },
    {
      name: "at",
      type: "datetime",
      description: "When the tag was scanned (ISO 8601)",
      required: true,
    },
  ],
  examples: ["when I tap my desk NFC tag, show today's plan"],
  matches(config, event) {
    const tag = optionalString(config.tag);
    return tag ? includesCI(refString(event, "tag"), tag) : true;
  },
  async hydrate(event) {
    return { tag: refString(event, "tag"), at: event.occurredAt };
  },
};

// ---------------------------------------------------------------------------
// ios.focus_changed
// ---------------------------------------------------------------------------

const focusConfigSchema = z.object({
  focus: z
    .string()
    .min(1)
    .max(100)
    .optional()
    .describe("Focus name fragment, e.g. `Work` (case-insensitive)"),
  on: z.boolean().optional().describe("True = focus turned on, false = turned off"),
});

export type FocusConfig = z.infer<typeof focusConfigSchema>;

const focusConfigFields: FieldSpec[] = [
  {
    name: "focus",
    type: "string",
    description: "Focus name fragment (case-insensitive)",
  },
  {
    name: "on",
    type: "boolean",
    description: "True = focus turned on, false = turned off",
  },
];

export const focusChangedTrigger: TriggerDef<
  FocusConfig,
  { focus: string; on: boolean; at: string }
> = {
  type: "ios.focus_changed",
  title: "iPhone focus mode changed",
  description:
    "Starts when an iPhone Focus automation in Shortcuts reports a focus mode turning on or off (optionally for one focus and/or one direction).",
  configSchema: focusConfigSchema,
  configFields: focusConfigFields,
  outputFields: [
    { name: "focus", type: "string", description: "Focus mode name", required: true },
    {
      name: "on",
      type: "boolean",
      description: "True when the focus turned on, false when it turned off",
      required: true,
    },
    {
      name: "at",
      type: "datetime",
      description: "When the focus changed (ISO 8601)",
      required: true,
    },
  ],
  examples: ["when Work focus turns on, silence non-work notifications", "when Sleep focus turns off, show my briefing"],
  matches(config, event) {
    const focus = optionalString(config.focus);
    if (focus && !includesCI(refString(event, "focus"), focus)) return false;
    if (typeof config.on === "boolean" && refBoolean(event, "on") !== config.on) {
      return false;
    }
    return true;
  },
  async hydrate(event) {
    return {
      focus: refString(event, "focus"),
      on: refBoolean(event, "on"),
      at: event.occurredAt,
    };
  },
};

// ---------------------------------------------------------------------------
// ios.manual
// ---------------------------------------------------------------------------

export const manualConfigSchema = z.object({
  name: z
    .string()
    .min(1)
    .max(200)
    .describe("Exact name of the Shortcut / home-screen button, e.g. `Log expense`"),
});

export type ManualConfig = z.infer<typeof manualConfigSchema>;

const manualConfigFields: FieldSpec[] = [
  {
    name: "name",
    type: "string",
    description: "Exact Shortcut name, e.g. `Log expense` (case-insensitive)",
    required: true,
  },
];

export const manualTrigger: TriggerDef<
  ManualConfig,
  { name: string; input: string; at: string }
> = {
  type: "ios.manual",
  title: "iPhone home-screen button",
  description:
    "Starts when you tap a mailpilot Shortcut (for example from the home screen). The Shortcut sends its name plus optional typed input.",
  configSchema: manualConfigSchema,
  configFields: manualConfigFields,
  outputFields: [
    {
      name: "name",
      type: "string",
      description: "Shortcut name reported by the button",
      required: true,
    },
    {
      name: "input",
      type: "string",
      description: "Optional text the button sent (untrusted)",
      untrusted: true,
    },
    {
      name: "at",
      type: "datetime",
      description: "When the button was tapped (ISO 8601)",
      required: true,
    },
  ],
  examples: ["when I tap Log expense, add what I type to my expense sheet"],
  matches(config, event) {
    return includesCI(refString(event, "name"), config.name);
  },
  async hydrate(event) {
    return {
      name: refString(event, "name"),
      input: refString(event, "input"),
      at: event.occurredAt,
    };
  },
};

export const iosTriggers: TriggerDef[] = [
  messageReceivedTrigger,
  appOpenedTrigger,
  appClosedTrigger,
  arrivedTrigger,
  leftTrigger,
  sharedTrigger,
  nfcTrigger,
  focusChangedTrigger,
  manualTrigger,
];
