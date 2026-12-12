import { describe, expect, it } from "vitest";

import {
  buildIosTriggerEvent,
  iosWebhookBodySchema,
  IOS_EVENT_MAX_BYTES,
  type IosWebhookBody,
} from "./event";

const NOW = new Date("2026-06-01T10:15:30.000Z");

function parse(payload: unknown): IosWebhookBody {
  return iosWebhookBodySchema.parse(payload);
}

describe("iOS webhook body validation", () => {
  it("accepts every documented event type", () => {
    const payloads: unknown[] = [
      { type: "message_received", sender: "HDFC", text: "₹349 debited" },
      { type: "app_opened", app: "Instagram" },
      { type: "app_closed", app: "Instagram" },
      { type: "arrived", place: "Office" },
      { type: "left", place: "Office" },
      { type: "shared", url: "https://example.com", title: "Example" },
      { type: "nfc", tag: "Desk" },
      { type: "focus_changed", focus: "Work", on: true },
      { type: "battery_level", level: 18, charging: false },
      { type: "battery_level", level: 88 },
      { type: "charger", connected: true },
      { type: "manual", name: "Log expense", input: "coffee" },
    ];

    for (const payload of payloads) {
      expect(iosWebhookBodySchema.safeParse(payload).success).toBe(true);
    }
  });

  it("rejects unknown types and missing required fields", () => {
    expect(iosWebhookBodySchema.safeParse({ type: "unknown" }).success).toBe(false);
    expect(iosWebhookBodySchema.safeParse({}).success).toBe(false);
    expect(
      iosWebhookBodySchema.safeParse({ type: "message_received", text: "hi" })
        .success,
    ).toBe(false);
    expect(iosWebhookBodySchema.safeParse({ type: "manual", name: "" }).success).toBe(
      false,
    );
    expect(
      iosWebhookBodySchema.safeParse({ type: "focus_changed", focus: "Work" })
        .success,
    ).toBe(false);
    expect(
      iosWebhookBodySchema.safeParse({ type: "battery_level", level: 101 }).success,
    ).toBe(false);
    expect(
      iosWebhookBodySchema.safeParse({ type: "battery_level", level: -1 }).success,
    ).toBe(false);
    expect(
      iosWebhookBodySchema.safeParse({ type: "battery_level", level: 18.5 }).success,
    ).toBe(false);
    expect(
      iosWebhookBodySchema.safeParse({ type: "charger", connected: "yes" }).success,
    ).toBe(false);
  });

  it("rejects an unparseable receivedAt", () => {
    expect(
      iosWebhookBodySchema.safeParse({
        type: "message_received",
        sender: "HDFC",
        text: "hi",
        receivedAt: "yesterday",
      }).success,
    ).toBe(false);
  });

  it("truncates over-long strings instead of rejecting them", () => {
    const parsed = parse({
      type: "message_received",
      sender: "S".repeat(500),
      text: "T".repeat(5000),
    });
    if (parsed.type !== "message_received") throw new Error("wrong type");
    expect(parsed.sender).toHaveLength(200);
    expect(parsed.text).toHaveLength(2000);
  });

  it("documents a 16 KB body limit", () => {
    expect(IOS_EVENT_MAX_BYTES).toBe(16 * 1024);
  });
});

describe("buildIosTriggerEvent", () => {
  it("builds an ios.* event with the validated payload as ref", () => {
    const event = buildIosTriggerEvent(
      parse({ type: "nfc", tag: "Desk" }),
      "user-1",
      NOW,
    );

    expect(event).toMatchObject({
      userId: "user-1",
      triggerType: "ios.nfc",
      ref: { type: "nfc", tag: "Desk" },
      occurredAt: NOW.toISOString(),
    });
    expect(event.eventId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("builds battery and charger refs", () => {
    const battery = buildIosTriggerEvent(
      parse({ type: "battery_level", level: 18, charging: true }),
      "user-1",
      NOW,
    );
    expect(battery).toMatchObject({
      triggerType: "ios.battery_level",
      ref: { type: "battery_level", level: 18, charging: true },
    });

    const withoutCharging = buildIosTriggerEvent(
      parse({ type: "battery_level", level: 18 }),
      "user-1",
      NOW,
    );
    expect(withoutCharging.ref).not.toHaveProperty("charging");

    const charger = buildIosTriggerEvent(
      parse({ type: "charger", connected: false }),
      "user-1",
      NOW,
    );
    expect(charger).toMatchObject({
      triggerType: "ios.charger",
      ref: { type: "charger", connected: false },
    });
  });

  it("uses a random event id for non-message events", () => {
    const body = parse({ type: "app_opened", app: "Instagram" });
    const a = buildIosTriggerEvent(body, "user-1", NOW);
    const b = buildIosTriggerEvent(body, "user-1", NOW);
    expect(a.eventId).not.toBe(b.eventId);
  });

  it("dedupes message_received within the same received minute", () => {
    const base = {
      type: "message_received",
      sender: "HDFC",
      text: "₹349 debited",
    };
    const a = buildIosTriggerEvent(
      parse({ ...base, receivedAt: "2026-06-01T10:15:02Z" }),
      "user-1",
      NOW,
    );
    const b = buildIosTriggerEvent(
      parse({ ...base, receivedAt: "2026-06-01T10:15:58Z" }),
      "user-1",
      NOW,
    );
    const c = buildIosTriggerEvent(
      parse({ ...base, receivedAt: "2026-06-01T10:16:00Z" }),
      "user-1",
      NOW,
    );

    expect(a.eventId).toBe(b.eventId);
    expect(a.eventId).toHaveLength(64);
    expect(a.eventId).not.toBe(c.eventId);
  });

  it("falls back to now when receivedAt is omitted", () => {
    const event = buildIosTriggerEvent(
      parse({ type: "message_received", sender: "HDFC", text: "hi" }),
      "user-1",
      NOW,
    );
    expect(event.occurredAt).toBe(NOW.toISOString());
    expect(event.ref.receivedAt).toBe(NOW.toISOString());
  });
});
