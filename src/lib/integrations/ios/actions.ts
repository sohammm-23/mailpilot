/**
 * iPhone actions (connection `ios`).
 *
 * None of these calls an Apple API from the server. Each pushes a JSON command
 * into the run's collector (see `src/lib/ios/commands.ts`), and the webhook
 * returns the commands to the Shortcut, which performs them on the phone.
 *
 * This only works for a workflow started by an iPhone Shortcut. In a
 * Gmail-triggered run there is no collector, so the action fails with a clear
 * message instead of silently doing nothing.
 */
import { z } from "zod";

import type { IosCommandCollector } from "@/lib/ios/commands";
import type {
  ActionDef,
  FieldSpec,
  StepContext,
  StepResult,
} from "@/lib/workflow/types";

const OUTSIDE_WEBHOOK_MESSAGE =
  "iPhone actions only work in workflows started from an iPhone Shortcut — use push.notify instead";

const isoDateTime = (label: string) =>
  z
    .string()
    .min(1)
    .max(40)
    .refine((value) => !Number.isNaN(Date.parse(value)), {
      message: `${label} must be an ISO 8601 date/time`,
    });

const commandOutputFields: FieldSpec[] = [
  {
    name: "commandType",
    type: "string",
    description: "Type of the queued iPhone command",
    required: true,
  },
];

const commandOutput = (commandType: string) => ({
  commandType,
});

async function collectorFrom(ctx: StepContext): Promise<IosCommandCollector> {
  try {
    const collector = await ctx.get<Partial<IosCommandCollector>>("ios");
    if (!collector || typeof collector.push !== "function") {
      throw new Error("no collector");
    }
    return collector as IosCommandCollector;
  } catch {
    throw new Error(OUTSIDE_WEBHOOK_MESSAGE);
  }
}

function summaryFor(commandType: string, title: string): string {
  switch (commandType) {
    case "reminder":
      return `queued a reminder: ${title}`;
    case "calendar_event":
      return `queued a calendar event: ${title}`;
    case "notification":
      return `queued a notification: ${title}`;
    case "open_url":
      return `queued opening ${title}`;
    case "clipboard":
      return "queued text on the clipboard";
    case "speak":
      return "queued spoken text";
    case "send_message":
      return `queued a message to ${title}`;
    default:
      return `queued a ${commandType} command`;
  }
}

// ---------------------------------------------------------------------------
// ios.create_reminder
// ---------------------------------------------------------------------------

export const createReminderInputSchema = z.object({
  title: z.string().min(1).max(500).describe("Reminder title"),
  notes: z.string().max(2000).optional().describe("Optional notes"),
  due: isoDateTime("due").optional().describe("Optional due date/time (ISO 8601)"),
  list: z
    .string()
    .min(1)
    .max(80)
    .optional()
    .describe("Apple Reminders list name (literal, not a template)"),
});

export type CreateReminderInput = z.infer<typeof createReminderInputSchema>;

const createReminderInputFields: FieldSpec[] = [
  { name: "title", type: "string", description: "Reminder title", required: true },
  { name: "notes", type: "string", description: "Optional notes" },
  { name: "due", type: "datetime", description: "Optional due date/time (ISO 8601)" },
  {
    name: "list",
    type: "string",
    description: "Apple Reminders list name (literal)",
    literalOnly: true,
  },
];

export const createReminderAction: ActionDef<
  CreateReminderInput,
  { commandType: string }
> = {
  type: "ios.create_reminder",
  title: "Create an iPhone reminder",
  description:
    "Queue a new reminder in Apple Reminders on the iPhone. The Shortcut creates it when it processes the response.",
  inputSchema: createReminderInputSchema,
  inputFields: createReminderInputFields,
  outputFields: commandOutputFields,
  sideEffect: true,
  undoable: false,
  examples: ["remind me to pay the bill tomorrow at 9am"],
  async execute(input, ctx): Promise<StepResult<{ commandType: string }>> {
    const collector = await collectorFrom(ctx);
    collector.push({
      type: "reminder",
      title: input.title,
      ...(input.notes !== undefined ? { notes: input.notes } : {}),
      ...(input.due !== undefined ? { due: input.due } : {}),
      ...(input.list !== undefined ? { list: input.list } : {}),
    });
    return {
      output: commandOutput("reminder"),
      summary: summaryFor("reminder", input.title),
    };
  },
};

// ---------------------------------------------------------------------------
// ios.add_calendar_event
// ---------------------------------------------------------------------------

export const addCalendarEventInputSchema = z.object({
  title: z.string().min(1).max(500).describe("Event title"),
  start: isoDateTime("start").describe("Start date/time (ISO 8601)"),
  end: isoDateTime("end").optional().describe("Optional end date/time (ISO 8601)"),
  allDay: z.boolean().optional().describe("True for an all-day event"),
  notes: z.string().max(2000).optional().describe("Optional notes"),
});

export type AddCalendarEventInput = z.infer<typeof addCalendarEventInputSchema>;

const addCalendarEventInputFields: FieldSpec[] = [
  { name: "title", type: "string", description: "Event title", required: true },
  { name: "start", type: "datetime", description: "Start date/time (ISO 8601)", required: true },
  { name: "end", type: "datetime", description: "Optional end date/time (ISO 8601)" },
  { name: "allDay", type: "boolean", description: "True for an all-day event" },
  { name: "notes", type: "string", description: "Optional notes" },
];

export const addCalendarEventAction: ActionDef<
  AddCalendarEventInput,
  { commandType: string }
> = {
  type: "ios.add_calendar_event",
  title: "Add event to the iPhone calendar",
  description:
    "Queue an event for the iPhone's on-device calendar. Use `calendar.create_event` instead when the event should go to Google Calendar with guests and reminders.",
  inputSchema: addCalendarEventInputSchema,
  inputFields: addCalendarEventInputFields,
  outputFields: commandOutputFields,
  sideEffect: true,
  undoable: false,
  examples: ["add the delivery date to my calendar", "block 3pm for the dentist"],
  async execute(input, ctx): Promise<StepResult<{ commandType: string }>> {
    const collector = await collectorFrom(ctx);
    collector.push({
      type: "calendar_event",
      title: input.title,
      start: input.start,
      ...(input.end !== undefined ? { end: input.end } : {}),
      ...(input.allDay !== undefined ? { allDay: input.allDay } : {}),
      ...(input.notes !== undefined ? { notes: input.notes } : {}),
    });
    return {
      output: commandOutput("calendar_event"),
      summary: summaryFor("calendar_event", input.title),
    };
  },
};

// ---------------------------------------------------------------------------
// ios.show_notification
// ---------------------------------------------------------------------------

export const showNotificationInputSchema = z.object({
  title: z.string().min(1).max(200).describe("Notification title"),
  body: z.string().min(1).max(2000).describe("Notification body"),
});

export type ShowNotificationInput = z.infer<typeof showNotificationInputSchema>;

const showNotificationInputFields: FieldSpec[] = [
  { name: "title", type: "string", description: "Notification title", required: true },
  { name: "body", type: "string", description: "Notification body", required: true },
];

export const showNotificationAction: ActionDef<
  ShowNotificationInput,
  { commandType: string }
> = {
  type: "ios.show_notification",
  title: "Show an iPhone notification",
  description:
    "Queue a local notification that the Shortcut displays on the iPhone. For a notification that arrives when the app is closed, use push.notify.",
  inputSchema: showNotificationInputSchema,
  inputFields: showNotificationInputFields,
  outputFields: commandOutputFields,
  sideEffect: true,
  undoable: false,
  examples: ["notify me when the workflow is done", "show a banner with today's summary"],
  async execute(input, ctx): Promise<StepResult<{ commandType: string }>> {
    const collector = await collectorFrom(ctx);
    collector.push({
      type: "notification",
      title: input.title,
      body: input.body,
    });
    return {
      output: commandOutput("notification"),
      summary: summaryFor("notification", input.title),
    };
  },
};

// ---------------------------------------------------------------------------
// ios.open_url
// ---------------------------------------------------------------------------

/** https links or an app scheme (shortcuts://, x-apple-reminderkit://, …). */
function isAllowedUrl(value: string): boolean {
  if (/\s/.test(value)) return false;
  const scheme = value.match(/^([a-z][a-z0-9+.-]*):\/\//i)?.[1]?.toLowerCase();
  if (!scheme) return false;
  return scheme === "https" || !["http", "javascript", "data", "file"].includes(scheme);
}

export const openUrlInputSchema = z.object({
  url: z
    .string()
    .min(1)
    .max(2048)
    .refine(isAllowedUrl, {
      message: 'url must be an https:// link or an app scheme such as "shortcuts://"',
    })
    .describe('https:// URL or app scheme such as "shortcuts://"'),
});

export type OpenUrlInput = z.infer<typeof openUrlInputSchema>;

const openUrlInputFields: FieldSpec[] = [
  {
    name: "url",
    type: "url",
    description: 'https:// URL or app scheme such as "shortcuts://" (literal)',
    required: true,
    literalOnly: true,
  },
];

export const openUrlAction: ActionDef<OpenUrlInput, { commandType: string }> = {
  type: "ios.open_url",
  title: "Open a URL on the iPhone",
  description:
    "Queue a URL for the Shortcut to open on the iPhone. Only https:// links and app schemes such as `shortcuts://` are allowed; the URL must be written literally so untrusted text cannot choose where the phone goes.",
  inputSchema: openUrlInputSchema,
  inputFields: openUrlInputFields,
  outputFields: commandOutputFields,
  sideEffect: true,
  undoable: false,
  examples: ["open my expense sheet in Numbers", "open the mailpilot dashboard"],
  async execute(input, ctx): Promise<StepResult<{ commandType: string }>> {
    const collector = await collectorFrom(ctx);
    collector.push({ type: "open_url", url: input.url });
    return {
      output: commandOutput("open_url"),
      summary: summaryFor("open_url", input.url),
    };
  },
};

// ---------------------------------------------------------------------------
// ios.copy_to_clipboard
// ---------------------------------------------------------------------------

export const copyToClipboardInputSchema = z.object({
  text: z.string().min(1).max(10_000).describe("Text to copy"),
});

export type CopyToClipboardInput = z.infer<typeof copyToClipboardInputSchema>;

const copyToClipboardInputFields: FieldSpec[] = [
  { name: "text", type: "string", description: "Text to copy", required: true },
];

export const copyToClipboardAction: ActionDef<
  CopyToClipboardInput,
  { commandType: string }
> = {
  type: "ios.copy_to_clipboard",
  title: "Copy text to the iPhone clipboard",
  description:
    "Queue text that the Shortcut copies to the iPhone clipboard (for pasting into another app).",
  inputSchema: copyToClipboardInputSchema,
  inputFields: copyToClipboardInputFields,
  outputFields: commandOutputFields,
  sideEffect: true,
  undoable: false,
  examples: ["copy the OTP to my clipboard", "copy the tracking number"],
  async execute(input, ctx): Promise<StepResult<{ commandType: string }>> {
    const collector = await collectorFrom(ctx);
    collector.push({ type: "clipboard", text: input.text });
    return {
      output: commandOutput("clipboard"),
      summary: summaryFor("clipboard", input.text),
    };
  },
};

// ---------------------------------------------------------------------------
// ios.speak
// ---------------------------------------------------------------------------

export const speakInputSchema = z.object({
  text: z.string().min(1).max(2000).describe("Text to speak aloud"),
});

export type SpeakInput = z.infer<typeof speakInputSchema>;

const speakInputFields: FieldSpec[] = [
  { name: "text", type: "string", description: "Text to speak aloud", required: true },
];

export const speakAction: ActionDef<SpeakInput, { commandType: string }> = {
  type: "ios.speak",
  title: "Speak text on the iPhone",
  description:
    "Queue text that the Shortcut reads aloud with the iPhone's voice (useful in the car or with headphones).",
  inputSchema: speakInputSchema,
  inputFields: speakInputFields,
  outputFields: commandOutputFields,
  sideEffect: true,
  undoable: false,
  examples: ["read my new emails aloud", "speak the amount I just spent"],
  async execute(input, ctx): Promise<StepResult<{ commandType: string }>> {
    const collector = await collectorFrom(ctx);
    collector.push({ type: "speak", text: input.text });
    return {
      output: commandOutput("speak"),
      summary: summaryFor("speak", input.text),
    };
  },
};

// ---------------------------------------------------------------------------
// ios.send_message
// ---------------------------------------------------------------------------

/** True when the user typed a `{{template}}` where only a literal is allowed. */
function hasTemplate(value: string): boolean {
  return value.includes("{{");
}

export const sendMessageInputSchema = z.object({
  to: z
    .string()
    .min(1)
    .max(200)
    .refine((value) => !hasTemplate(value), {
      message:
        "to must be a literal phone number or contact name — {{templates}} are not allowed",
    })
    .describe("Phone number or contact name you typed (literal, not a template)"),
  text: z.string().min(1).max(1000).describe("Message text (≤1000 characters)"),
});

export type SendMessageInput = z.infer<typeof sendMessageInputSchema>;

const sendMessageInputFields: FieldSpec[] = [
  {
    name: "to",
    type: "string",
    description:
      "Phone number or contact name the user typed, e.g. `+91 98765 43210` or `Mom` (literal — no templates)",
    required: true,
    literalOnly: true,
  },
  {
    name: "text",
    type: "string",
    description: "Message body (≤1000 characters)",
    required: true,
  },
];

export const sendMessageAction: ActionDef<
  SendMessageInput,
  { commandType: string }
> = {
  type: "ios.send_message",
  title: "Send an iPhone message",
  description:
    "Queue a text message for the iPhone's Messages app. The phone runs Shortcuts' \"Send Message\" action with the given text; iOS may still ask the user to confirm before sending. mailpilot never sends the message itself, and `to` must be a phone number or contact name the user typed literally.",
  inputSchema: sendMessageInputSchema,
  inputFields: sendMessageInputFields,
  outputFields: commandOutputFields,
  sideEffect: true,
  undoable: false,
  examples: [
    "text Mom that I'll be late",
    "send the tracking number to +91 98765 43210",
  ],
  async execute(input, ctx): Promise<StepResult<{ commandType: string }>> {
    const collector = await collectorFrom(ctx);
    collector.push({ type: "send_message", to: input.to, text: input.text });
    return {
      output: commandOutput("send_message"),
      summary: summaryFor("send_message", input.to),
    };
  },
};

// ---------------------------------------------------------------------------
// ios.reply_to_sender
// ---------------------------------------------------------------------------

/**
 * The one template `ios.reply_to_sender` accepts. The runner resolves it to the
 * sender of the SMS that triggered the run, so the action never needs to parse
 * a phone number out of the message body.
 */
export const TRIGGER_SENDER_TEMPLATE = "{{trigger.sender}}";

export const replyToSenderInputSchema = z.object({
  to: z
    .string()
    .min(1)
    .max(200)
    .refine(
      (value) => value === TRIGGER_SENDER_TEMPLATE || !hasTemplate(value),
      {
        message: `to must be exactly "${TRIGGER_SENDER_TEMPLATE}" (the sender of the SMS that triggered the run) — no other template is allowed`,
      },
    )
    .describe(
      `Always exactly ${TRIGGER_SENDER_TEMPLATE} — the sender of the SMS that triggered the run`,
    ),
  text: z.string().min(1).max(1000).describe("Reply text (≤1000 characters)"),
});

export type ReplyToSenderInput = z.infer<typeof replyToSenderInputSchema>;

const replyToSenderInputFields: FieldSpec[] = [
  {
    name: "to",
    type: "string",
    description: `Must be exactly ${TRIGGER_SENDER_TEMPLATE}: the sender of the SMS that triggered this run. The compiler fills this in; it is never parsed from the message text. Only works with the "iPhone message received" trigger.`,
    required: true,
    literalOnly: true,
    allowedTemplates: [TRIGGER_SENDER_TEMPLATE],
  },
  {
    name: "text",
    type: "string",
    description: "Reply body (≤1000 characters)",
    required: true,
  },
];

export const replyToSenderAction: ActionDef<
  ReplyToSenderInput,
  { commandType: string }
> = {
  type: "ios.reply_to_sender",
  title: "Reply to the iPhone sender",
  description:
    `Queue a text message back to the same sender that triggered the run. Only usable with the "iPhone message received" trigger: \`to\` must be exactly ${TRIGGER_SENDER_TEMPLATE}, which the runner resolves to the sender reported by the Messages automation (never parsed from the SMS text). The phone runs Shortcuts' "Send Message" action and iOS may ask the user to confirm.`,
  inputSchema: replyToSenderInputSchema,
  inputFields: replyToSenderInputFields,
  outputFields: commandOutputFields,
  sideEffect: true,
  undoable: false,
  examples: ["reply to the sender that they got the wrong number"],
  async execute(input, ctx): Promise<StepResult<{ commandType: string }>> {
    const collector = await collectorFrom(ctx);
    collector.push({ type: "send_message", to: input.to, text: input.text });
    return {
      output: commandOutput("send_message"),
      summary: "queued a reply to the sender",
    };
  },
};

export const iosActions: ActionDef[] = [
  createReminderAction,
  addCalendarEventAction,
  showNotificationAction,
  openUrlAction,
  copyToClipboardAction,
  speakAction,
  sendMessageAction,
  replyToSenderAction,
];
