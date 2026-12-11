/**
 * Test fixtures: small fake integrations (no network, no real catalogs) plus a
 * synthetic large catalog for the token-budget test, and a scripted LLM.
 */
import { z } from "zod";

import type {
  ActionDef,
  FieldSpec,
  FieldType,
  Integration,
  JsonObject,
  TriggerDef,
} from "@/lib/workflow/types";
import type { ChatMessage, LLMProvider } from "@/lib/llm/types";

import { conditionSchema } from "@/lib/workflow/compiler/schema";

type TriggerInput = {
  type: string;
  title: string;
  description: string;
  configSchema: z.ZodType;
  configFields?: FieldSpec[];
  outputFields?: FieldSpec[];
};

function trigger(def: TriggerInput): TriggerDef {
  return {
    configFields: [],
    outputFields: [],
    ...def,
    hydrate: async () => ({}),
  } as unknown as TriggerDef;
}

type ActionInput = {
  type: string;
  title: string;
  description: string;
  inputSchema: z.ZodType;
  inputFields?: FieldSpec[];
  outputFields?: FieldSpec[];
  sideEffect?: boolean;
  undoable?: boolean;
  dynamicOutputFields?: (input: JsonObject) => FieldSpec[];
};

function action(def: ActionInput): ActionDef {
  return {
    inputFields: [],
    outputFields: [],
    sideEffect: false,
    undoable: false,
    ...def,
    execute: async () => ({ output: {}, summary: def.type }),
  } as unknown as ActionDef;
}

const EXTRACT_TYPES = new Set<FieldType>([
  "string",
  "number",
  "boolean",
  "date",
  "datetime",
  "email",
  "url",
]);

const emptyObject = z.object({});

const core: Integration = {
  id: "core",
  title: "Built-ins",
  description: "Control flow helpers that work without any connection.",
  connection: "none",
  triggers: [
    trigger({
      type: "core.run_once",
      title: "Run once",
      description: "Runs a single time right after saving; for one-off requests.",
      configSchema: z.object({}),
      outputFields: [
        { name: "ranAt", type: "datetime", description: "when it ran" },
      ],
    }),
  ],
  actions: [
    action({
      type: "filter",
      title: "Filter",
      description: "Stop the workflow unless every condition passes.",
      inputSchema: z.object({
        all: z.array(conditionSchema),
        any: z.array(conditionSchema).optional(),
      }),
      inputFields: [
        {
          name: "all",
          type: "object[]",
          description: "conditions that must all pass",
        },
        {
          name: "any",
          type: "object[]",
          description: "at least one must pass",
          required: false,
        },
      ],
    }),
    action({
      type: "format",
      title: "Format text",
      description: "Build a text string from templates.",
      inputSchema: z.object({
        template: z.string(),
        values: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
      }),
      inputFields: [
        { name: "template", type: "string", description: "text with templates" },
      ],
      outputFields: [
        { name: "text", type: "string", description: "rendered text" },
      ],
    }),
  ],
};

const ai: Integration = {
  id: "ai",
  title: "AI steps",
  description:
    "Extract, classify and summarize text. Outputs are validated against the fields you name.",
  connection: "none",
  triggers: [],
  actions: [
    action({
      type: "ai.extract",
      title: "Extract fields",
      description:
        "Extract named fields from text. Outputs one field per requested name.",
      inputSchema: z.object({
        fields: z
          .array(
            z.object({
              name: z.string().min(1),
              type: z.enum([
                "string",
                "number",
                "boolean",
                "date",
                "datetime",
                "email",
                "url",
              ]),
              description: z.string(),
            }),
          )
          .min(1),
        text: z.string(),
      }),
      inputFields: [
        {
          name: "fields",
          type: "object[]",
          description: "fields to extract: name, type, description",
          required: true,
        },
        { name: "text", type: "string", description: "text to read", required: true },
      ],
      dynamicOutputFields: (input) => {
        const raw = input.fields;
        if (!Array.isArray(raw)) return [];
        const output: FieldSpec[] = [];
        for (const item of raw) {
          if (item === null || typeof item !== "object" || Array.isArray(item)) {
            continue;
          }
          const name = item.name;
          const type = item.type;
          if (typeof name !== "string" || typeof type !== "string") continue;
          if (!EXTRACT_TYPES.has(type as FieldType)) continue;
          output.push({
            name,
            type: type as FieldType,
            description:
              typeof item.description === "string" ? item.description : name,
          });
        }
        return output;
      },
    }),
    action({
      type: "ai.classify",
      title: "Classify",
      description: "Answer a yes/no question about text.",
      inputSchema: z.object({
        text: z.string(),
        question: z.string(),
        labels: z.array(z.string()).optional(),
      }),
      inputFields: [
        { name: "text", type: "string", description: "text to classify", required: true },
        { name: "question", type: "string", description: "yes/no question", required: true },
      ],
      outputFields: [
        { name: "answer", type: "boolean", description: "yes/no answer" },
        { name: "label", type: "string", description: "chosen label" },
      ],
    }),
    action({
      type: "ai.summarize",
      title: "Summarize",
      description: "Summarize text in a few sentences.",
      inputSchema: z.object({
        text: z.string(),
        maxWords: z.number().optional(),
      }),
      inputFields: [
        { name: "text", type: "string", description: "text to summarize", required: true },
        {
          name: "maxWords",
          type: "number",
          description: "maximum words",
          required: false,
        },
      ],
      outputFields: [
        { name: "summary", type: "string", description: "short summary" },
      ],
    }),
  ],
};

const gmail: Integration = {
  id: "gmail",
  title: "Gmail",
  description: "Read and organize Gmail messages.",
  connection: "google",
  limitations: ["cannot send email (drafts only)", "cannot delete messages"],
  triggers: [
    trigger({
      type: "gmail.new_email",
      title: "New email",
      description: "Fires when a new email arrives in the inbox.",
      configSchema: z.object({
        from: z.string().optional(),
        subjectContains: z.string().optional(),
        label: z.string().optional(),
        hasAttachment: z.boolean().optional(),
      }),
      configFields: [
        {
          name: "from",
          type: "string",
          description: "sender address or fragment",
          required: false,
        },
        {
          name: "subjectContains",
          type: "string",
          description: "text in the subject",
          required: false,
        },
      ],
      outputFields: [
        { name: "gmailId", type: "string", description: "Gmail message id" },
        { name: "from", type: "string", description: "sender name", untrusted: true },
        { name: "fromAddress", type: "email", description: "sender address" },
        { name: "subject", type: "string", description: "subject", untrusted: true },
        { name: "snippet", type: "string", description: "preview", untrusted: true },
        { name: "body", type: "string", description: "plain text body", untrusted: true },
        { name: "receivedAt", type: "datetime", description: "when it arrived" },
        { name: "labels", type: "string[]", description: "Gmail labels" },
        { name: "hasAttachment", type: "boolean", description: "has attachment" },
      ],
    }),
  ],
  actions: [
    action({
      type: "gmail.star",
      title: "Star",
      description: "Star a message.",
      inputSchema: z.object({ gmailId: z.string() }),
      inputFields: [
        {
          name: "gmailId",
          type: "string",
          description: "Gmail message id, usually {{trigger.gmailId}}",
          required: true,
        },
      ],
      sideEffect: true,
      undoable: true,
    }),
    action({
      type: "gmail.add_label",
      title: "Add label",
      description: "Add a label to a message.",
      inputSchema: z.object({ gmailId: z.string(), label: z.string() }),
      inputFields: [
        {
          name: "gmailId",
          type: "string",
          description: "Gmail message id",
          required: true,
        },
        {
          name: "label",
          type: "string",
          description: "label name",
          literalOnly: true,
          required: true,
        },
      ],
      outputFields: [{ name: "labels", type: "string[]", description: "labels" }],
      sideEffect: true,
      undoable: true,
    }),
    action({
      type: "gmail.archive",
      title: "Archive",
      description: "Archive a message.",
      inputSchema: z.object({ gmailId: z.string() }),
      inputFields: [
        {
          name: "gmailId",
          type: "string",
          description: "Gmail message id",
          required: true,
        },
      ],
      sideEffect: true,
      undoable: true,
    }),
  ],
};

const calendar: Integration = {
  id: "calendar",
  title: "Google Calendar",
  description: "Create Google Calendar events.",
  connection: "google",
  triggers: [],
  actions: [
    action({
      type: "calendar.create_event",
      title: "Create event",
      description: "Create a calendar event.",
      inputSchema: z.object({
        title: z.string(),
        start: z.string(),
        end: z.string(),
        allDay: z.boolean(),
        description: z.string().optional(),
        location: z.string().optional(),
        repeat: z
          .object({
            frequency: z.enum(["daily", "weekly", "monthly", "yearly"]),
            interval: z.number().optional(),
            byWeekday: z.array(z.string()).optional(),
            until: z.string().optional(),
            count: z.number().optional(),
          })
          .optional(),
      }),
      inputFields: [
        { name: "title", type: "string", description: "event title", required: true },
        { name: "start", type: "date", description: "start date", required: true },
        { name: "end", type: "date", description: "end date", required: true },
        { name: "allDay", type: "boolean", description: "all-day event" },
        {
          name: "description",
          type: "string",
          description: "event notes",
          required: false,
        },
        {
          name: "location",
          type: "string",
          description: "event location",
          required: false,
        },
        {
          name: "repeat",
          type: "object",
          description: "repeat rule: frequency, interval, byWeekday, until or count",
          required: false,
        },
      ],
      outputFields: [
        { name: "eventId", type: "string", description: "created event id" },
        { name: "htmlLink", type: "url", description: "link to the event" },
        { name: "event", type: "object", description: "created event" },
      ],
      sideEffect: true,
      undoable: true,
    }),
  ],
};

const sheets: Integration = {
  id: "sheets",
  title: "Google Sheets",
  description: "Append rows to a Google Sheet.",
  connection: "google",
  triggers: [],
  actions: [
    action({
      type: "sheets.append_row",
      title: "Append row",
      description: "Append one row to a sheet.",
      inputSchema: z.object({
        sheet: z.string(),
        values: z.array(z.string()),
      }),
      inputFields: [
        {
          name: "sheet",
          type: "string",
          description: "sheet tab name",
          literalOnly: true,
          required: true,
        },
        {
          name: "values",
          type: "string[]",
          description: "cell values",
          required: true,
        },
      ],
      outputFields: [{ name: "row", type: "number", description: "row number" }],
      sideEffect: true,
      undoable: true,
    }),
  ],
};

const push: Integration = {
  id: "push",
  title: "Web push",
  description: "Send a notification to the user's devices.",
  connection: "push",
  triggers: [],
  actions: [
    action({
      type: "push.notify",
      title: "Send notification",
      description: "Send a web push notification.",
      inputSchema: z.object({
        title: z.string(),
        body: z.string(),
        url: z.string().optional(),
      }),
      inputFields: [
        { name: "title", type: "string", description: "notification title", required: true },
        { name: "body", type: "string", description: "notification body", required: true },
        {
          name: "url",
          type: "url",
          description: "link to open",
          required: false,
          literalOnly: true,
        },
      ],
      sideEffect: true,
    }),
  ],
};

const schedule: Integration = {
  id: "schedule",
  title: "Schedule",
  description: "Start a workflow on a recurring schedule.",
  connection: "none",
  triggers: [
    trigger({
      type: "schedule.cron",
      title: "On a schedule",
      description: "Fires on a recurring cron schedule.",
      configSchema: z.object({
        cron: z.string(),
        timeZone: z.string().optional(),
      }),
      configFields: [
        { name: "cron", type: "string", description: "5-field cron expression", required: true },
        {
          name: "timeZone",
          type: "string",
          description: "IANA time zone",
          required: false,
        },
      ],
      outputFields: [
        { name: "firedAt", type: "datetime", description: "scheduled time" },
      ],
    }),
  ],
  actions: [],
};

const youtube: Integration = {
  id: "youtube",
  title: "YouTube",
  description: "Watch a YouTube channel's uploads.",
  connection: "none",
  triggers: [
    trigger({
      type: "youtube.new_video",
      title: "New video",
      description: "Fires when a watched channel uploads a video.",
      configSchema: z.object({ channel: z.string() }),
      configFields: [
        { name: "channel", type: "string", description: "channel handle or id" },
      ],
      outputFields: [
        { name: "title", type: "string", description: "video title", untrusted: true },
        { name: "url", type: "url", description: "video URL" },
        { name: "description", type: "string", description: "description", untrusted: true },
        { name: "channelTitle", type: "string", description: "channel name" },
        { name: "publishedAt", type: "datetime", description: "publish time" },
      ],
    }),
  ],
  actions: [],
};

const ios: Integration = {
  id: "ios",
  title: "iPhone Shortcuts",
  description: "Triggers from the iPhone Shortcuts app.",
  connection: "ios",
  triggers: [
    trigger({
      type: "ios.message_received",
      title: "Message received",
      description: "Fires when an SMS or message arrives.",
      configSchema: z.object({ contains: z.array(z.string()).optional() }),
      configFields: [
        {
          name: "contains",
          type: "string[]",
          description: "only messages containing these words",
          required: false,
        },
      ],
      outputFields: [
        { name: "sender", type: "string", description: "sender", untrusted: true },
        { name: "text", type: "string", description: "message text", untrusted: true },
        { name: "receivedAt", type: "datetime", description: "received time" },
      ],
    }),
  ],
  actions: [],
};

/** All fixture integrations (8, with the v2 planned type names). */
export function fixtureIntegrations(): Integration[] {
  return [core, ai, gmail, calendar, sheets, push, schedule, youtube, ios];
}

/** 6 integrations × 8 actions, used only for the catalog token budget test. */
export function syntheticIntegrations(
  integrationCount = 6,
  actionsPerIntegration = 8,
): Integration[] {
  return Array.from({ length: integrationCount }, (_, integrationIndex) => {
    const id = `app${integrationIndex + 1}`;
    return {
      id,
      title: `App ${integrationIndex + 1}`,
      description: `Example integration ${integrationIndex + 1} with a medium-sized catalog.`,
      connection: "none" as const,
      limitations: ["cannot send messages", "cannot delete data"],
      triggers: [
        trigger({
          type: `${id}.new_item`,
          title: "New item",
          description: "Fires when a new item appears in the account.",
          configSchema: z.object({ folder: z.string() }),
          configFields: [
            {
              name: "folder",
              type: "string",
              description: "folder to watch",
              required: false,
            },
          ],
          outputFields: [
            { name: "id", type: "string", description: "item id" },
            { name: "title", type: "string", description: "item title" },
            {
              name: "createdAt",
              type: "datetime",
              description: "creation time",
            },
          ],
        }),
      ],
      actions: Array.from({ length: actionsPerIntegration }, (_, actionIndex) =>
        action({
          type: `${id}.action_${actionIndex + 1}`,
          title: `Action ${actionIndex + 1}`,
          description: `Does action ${actionIndex + 1} on the account.`,
          inputSchema: emptyObject,
          inputFields: [
            {
              name: "target",
              type: "string",
              description: "target identifier",
            },
            {
              name: "note",
              type: "string",
              description: "optional note",
              required: false,
            },
          ],
          outputFields: [
            { name: "result", type: "string", description: "result value" },
            { name: "count", type: "number", description: "affected count" },
          ],
          sideEffect: actionIndex % 2 === 0,
        }),
      ),
    };
  });
}

/** LLM stub that replays queued raw responses through the requested schema. */
export class ScriptedProvider implements LLMProvider {
  id = "scripted";
  calls: { messages: ChatMessage[]; temperature?: number }[] = [];
  private readonly queue: unknown[];

  constructor(responses: unknown[]) {
    this.queue = [...responses];
  }

  async generateJSON<T>(opts: {
    schema: z.ZodType<T>;
    messages: ChatMessage[];
    temperature?: number;
  }): Promise<T> {
    this.calls.push({
      messages: [...opts.messages],
      temperature: opts.temperature,
    });
    if (this.queue.length === 0) {
      throw new Error("ScriptedProvider: no response queued");
    }
    return opts.schema.parse(this.queue.shift());
  }
}
