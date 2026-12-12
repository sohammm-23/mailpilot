/**
 * `push` integration: send a Web Push notification to the user's own devices.
 *
 * Note: the target URL is `literalOnly` — untrusted email text must never
 * decide where a notification sends the user. No undo: a delivered notification
 * cannot be recalled.
 */
import { z } from "zod";

import type { PushService } from "@/lib/push/service";
import { notificationUrlSchema } from "@/lib/push/schema";
import { NoPushDevicesError } from "@/lib/push/send";
import type {
  ActionDef,
  FieldSpec,
  Integration,
} from "@/lib/workflow/types";

export const TITLE_MAX_LENGTH = 60;
export const BODY_MAX_LENGTH = 240;

export const pushNotifyInputSchema = z.object({
  title: z
    .string()
    .min(1)
    .max(TITLE_MAX_LENGTH)
    .describe("Notification title, at most 60 characters"),
  body: z
    .string()
    .min(1)
    .max(BODY_MAX_LENGTH)
    .describe("Notification body, at most 240 characters"),
  url: notificationUrlSchema
    .optional()
    .describe(
      "Where tapping the notification goes: a path on this site (/automations) or an https URL. Literal only.",
    ),
});

export type PushNotifyInput = z.infer<typeof pushNotifyInputSchema>;

export type PushNotifyOutput = {
  sent: number;
  failed: number;
};

const PUSH_NOTIFY_INPUT_FIELDS: FieldSpec[] = [
  {
    name: "title",
    type: "string",
    description: "Notification title, at most 60 characters.",
    required: true,
  },
  {
    name: "body",
    type: "string",
    description: "Notification body, at most 240 characters. Templates allowed.",
    required: true,
  },
  {
    name: "url",
    type: "url",
    description:
      "Where tapping the notification goes: a path on this site (/automations) or an https URL. Literal only. Templates are rejected.",
    required: false,
    literalOnly: true,
  },
];

const PUSH_NOTIFY_OUTPUT_FIELDS: FieldSpec[] = [
  {
    name: "sent",
    type: "number",
    description: "Number of devices that accepted the notification.",
  },
  {
    name: "failed",
    type: "number",
    description: "Number of devices that failed (expired subscriptions are removed).",
  },
];

export const pushNotifyAction: ActionDef<PushNotifyInput, PushNotifyOutput> = {
  type: "push.notify",
  title: "Send a push notification",
  description:
    "Sends a notification to the devices where you enabled notifications in mailpilot. Include the useful details in the body.",
  inputSchema: pushNotifyInputSchema,
  inputFields: PUSH_NOTIFY_INPUT_FIELDS,
  outputFields: PUSH_NOTIFY_OUTPUT_FIELDS,
  sideEffect: true,
  undoable: false,
  examples: [
    "send me a notification when a package is out for delivery",
    "notify me that the expense was logged",
  ],
  execute: async (input, ctx) => {
    const parsed = pushNotifyInputSchema.parse(input);
    const push = await ctx.get<PushService>("push");
    const result = await push.send({
      title: parsed.title,
      body: parsed.body,
      ...(parsed.url ? { url: parsed.url } : {}),
      tag: "mailpilot",
    });

    if (result.sent === 0 && result.failed === 0) throw new NoPushDevicesError();
    if (result.sent === 0) {
      throw new Error(
        `Could not deliver the notification to any of the ${result.failed} device(s). Check Settings, then Notifications.`,
      );
    }

    return {
      output: { sent: result.sent, failed: result.failed },
      summary: `sent a notification to ${result.sent} device(s)`,
    };
  },
};

export const pushIntegration: Integration = {
  id: "push",
  title: "Push notifications",
  description:
    "Send a notification to your own phone or computer where you enabled mailpilot notifications.",
  connection: "push",
  triggers: [],
  actions: [pushNotifyAction],
  limitations: [
    "Notifications go to devices where you enabled them in mailpilot; iPhone requires adding mailpilot to the Home Screen",
    "Cannot send notifications to anyone else. Only your own devices.",
    "A delivered notification cannot be edited or undone.",
  ],
};
