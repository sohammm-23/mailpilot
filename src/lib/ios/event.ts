/**
 * Wire payloads accepted by `POST /api/ios/event` (called from a Shortcut's
 * "Get Contents of URL" action) and their conversion to a `TriggerEvent`.
 *
 * Every request is one event. `message_received` is special because Shortcuts
 * may retry an automation: its event id is derived from the sender, the text
 * and the received minute, so a retry inside the same minute is idempotent in
 * the runner (the second run returns the first terminal run).
 */
import { createHash, randomUUID } from "node:crypto";

import { z } from "zod";

import type { JsonObject, TriggerEvent } from "@/lib/workflow/types";

/** Trigger name suffix → full type is `ios.<type>`. */
export const IOS_EVENT_TYPES = [
  "message_received",
  "app_opened",
  "app_closed",
  "arrived",
  "left",
  "shared",
  "nfc",
  "focus_changed",
  "battery_level",
  "charger",
  "manual",
] as const;

export type IosEventType = (typeof IOS_EVENT_TYPES)[number];

export const IOS_EVENT_MAX_BYTES = 16 * 1024;

const SENDER_MAX = 200;
const TEXT_MAX = 2000;
const APP_MAX = 100;
const PLACE_MAX = 200;
const SHORT_MAX = 200;
const URL_MAX = 2048;
const TITLE_MAX = 500;

/** Truncate over-long strings instead of rejecting a Shortcut payload. */
function clipped(max: number, min = 0) {
  return z.preprocess(
    (value) => (typeof value === "string" ? value.slice(0, max) : value),
    z.string().min(min).max(max),
  );
}

const receivedAt = z.preprocess(
  (value) => (typeof value === "string" ? value.slice(0, 40) : value),
  z
    .string()
    .refine((value) => !Number.isNaN(Date.parse(value)), {
      message: "receivedAt must be an ISO 8601 date",
    })
    .optional(),
);

const messageReceivedSchema = z.object({
  type: z.literal("message_received"),
  sender: clipped(SENDER_MAX, 1),
  text: clipped(TEXT_MAX),
  receivedAt,
});

const appEventSchema = (type: "app_opened" | "app_closed") =>
  z.object({
    type: z.literal(type),
    app: clipped(APP_MAX, 1),
  });

const placeEventSchema = (type: "arrived" | "left") =>
  z.object({
    type: z.literal(type),
    place: clipped(PLACE_MAX, 1),
  });

const sharedSchema = z.object({
  type: z.literal("shared"),
  text: clipped(TEXT_MAX).optional(),
  url: clipped(URL_MAX).optional(),
  title: clipped(TITLE_MAX).optional(),
});

const nfcSchema = z.object({
  type: z.literal("nfc"),
  tag: clipped(SHORT_MAX, 1),
});

const focusChangedSchema = z.object({
  type: z.literal("focus_changed"),
  focus: clipped(APP_MAX, 1),
  on: z.boolean(),
});

const batteryLevelSchema = z.object({
  type: z.literal("battery_level"),
  level: z.number().int().min(0).max(100),
  charging: z.boolean().optional(),
});

const chargerSchema = z.object({
  type: z.literal("charger"),
  connected: z.boolean(),
});

const manualSchema = z.object({
  type: z.literal("manual"),
  name: clipped(SHORT_MAX, 1),
  input: clipped(TEXT_MAX).optional(),
});

export const iosWebhookBodySchema = z.discriminatedUnion("type", [
  messageReceivedSchema,
  appEventSchema("app_opened"),
  appEventSchema("app_closed"),
  placeEventSchema("arrived"),
  placeEventSchema("left"),
  sharedSchema,
  nfcSchema,
  focusChangedSchema,
  batteryLevelSchema,
  chargerSchema,
  manualSchema,
]);

export type IosWebhookBody = z.infer<typeof iosWebhookBodySchema>;

/** Short, safe description for a 400 response. */
export function describeBodyError(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return "Invalid request body";
  const path = issue.path.join(".");
  return path ? `${path}: ${issue.message}` : issue.message;
}

function minuteBucket(ms: number): number {
  return Math.floor(ms / 60_000);
}

/**
 * Stable event id for a message: `sha256(sender + text + receivedAt minute)`.
 * iOS may retry a Shortcut; the same SMS in the same minute must not run the
 * workflow twice.
 */
export function messageEventId(
  sender: string,
  text: string,
  at: number,
): string {
  return createHash("sha256")
    .update(`${sender}\n${text}\n${minuteBucket(at)}`)
    .digest("hex");
}

/**
 * Convert a validated payload into the engine's event. `userId` comes from the
 * bearer token, never from the request body.
 */
export function buildIosTriggerEvent(
  payload: IosWebhookBody,
  userId: string,
  now: Date,
): TriggerEvent {
  const nowIso = now.toISOString();
  const triggerType = `ios.${payload.type}`;

  if (payload.type === "message_received") {
    const occurredAt = payload.receivedAt
      ? new Date(payload.receivedAt)
      : new Date(nowIso);
    const occurredIso = occurredAt.toISOString();
    return {
      userId,
      triggerType,
      eventId: messageEventId(payload.sender, payload.text, occurredAt.getTime()),
      ref: {
        type: payload.type,
        sender: payload.sender,
        text: payload.text,
        receivedAt: occurredIso,
      },
      occurredAt: occurredIso,
    };
  }

  const ref: JsonObject = { type: payload.type };
  switch (payload.type) {
    case "app_opened":
    case "app_closed":
      ref.app = payload.app;
      break;
    case "arrived":
    case "left":
      ref.place = payload.place;
      break;
    case "shared":
      if (payload.text !== undefined) ref.text = payload.text;
      if (payload.url !== undefined) ref.url = payload.url;
      if (payload.title !== undefined) ref.title = payload.title;
      break;
    case "nfc":
      ref.tag = payload.tag;
      break;
    case "focus_changed":
      ref.focus = payload.focus;
      ref.on = payload.on;
      break;
    case "battery_level":
      ref.level = payload.level;
      if (payload.charging !== undefined) ref.charging = payload.charging;
      break;
    case "charger":
      ref.connected = payload.connected;
      break;
    case "manual":
      ref.name = payload.name;
      if (payload.input !== undefined) ref.input = payload.input;
      break;
  }

  return {
    userId,
    triggerType,
    eventId: randomUUID(),
    ref,
    occurredAt: nowIso,
  };
}
