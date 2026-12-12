import { describe, expect, it } from "vitest";

import type { JsonObject, TriggerEvent } from "@/lib/workflow/types";

import {
  appClosedTrigger,
  appOpenedTrigger,
  arrivedTrigger,
  batteryLevelConfigSchema,
  batteryLevelTrigger,
  chargerConfigSchema,
  chargerTrigger,
  focusChangedTrigger,
  leftTrigger,
  manualConfigSchema,
  manualTrigger,
  messageReceivedConfigSchema,
  messageReceivedTrigger,
  nfcTrigger,
  sharedTrigger,
} from "./triggers";

function event(triggerType: string, ref: JsonObject): TriggerEvent {
  return {
    userId: "user-1",
    triggerType,
    eventId: "event-1",
    ref,
    occurredAt: "2026-06-01T10:15:00.000Z",
  };
}

describe("ios.message_received matches", () => {
  const message = event("ios.message_received", {
    type: "message_received",
    sender: "HDFC Bank",
    text: "INR 349 debited from A/c ••1234 at SWIGGY",
    receivedAt: "2026-06-01T10:15:00.000Z",
  });

  it("matches with no config", () => {
    expect(
      messageReceivedTrigger.matches!(
        messageReceivedConfigSchema.parse({}),
        message,
      ),
    ).toBe(true);
  });

  it("matches sender and any of several phrases case-insensitively", () => {
    const config = messageReceivedConfigSchema.parse({
      senderContains: "hdfc",
      textContains: ["credited", "DEBITED"],
    });
    expect(messageReceivedTrigger.matches!(config, message)).toBe(true);

    expect(
      messageReceivedTrigger.matches!(
        messageReceivedConfigSchema.parse({ senderContains: "ICICI" }),
        message,
      ),
    ).toBe(false);
    expect(
      messageReceivedTrigger.matches!(
        messageReceivedConfigSchema.parse({ textContains: ["credited", "refund"] }),
        message,
      ),
    ).toBe(false);
  });

  it("hydrates sender, text and receivedAt", async () => {
    await expect(messageReceivedTrigger.hydrate(message, {} as never)).resolves.toEqual({
      sender: "HDFC Bank",
      text: "INR 349 debited from A/c ••1234 at SWIGGY",
      receivedAt: "2026-06-01T10:15:00.000Z",
    });
  });
});

describe("ios app / place / nfc / focus / manual matches", () => {
  it("filters app_opened and app_closed by app fragment", () => {
    const opened = event("ios.app_opened", { app: "Instagram" });
    expect(appOpenedTrigger.matches!({}, opened)).toBe(true);
    expect(appOpenedTrigger.matches!({ app: "insta" }, opened)).toBe(true);
    expect(appOpenedTrigger.matches!({ app: "Slack" }, opened)).toBe(false);

    const closed = event("ios.app_closed", { app: "Instagram" });
    expect(appClosedTrigger.matches!({ app: "INSTAGRAM" }, closed)).toBe(true);
  });

  it("filters arrived and left by place", () => {
    const arrived = event("ios.arrived", { place: "Office" });
    expect(arrivedTrigger.matches!({}, arrived)).toBe(true);
    expect(arrivedTrigger.matches!({ place: "off" }, arrived)).toBe(true);
    expect(arrivedTrigger.matches!({ place: "Home" }, arrived)).toBe(false);

    const left = event("ios.left", { place: "Office" });
    expect(leftTrigger.matches!({ place: "Office" }, left)).toBe(true);
  });

  it("filters nfc by tag", () => {
    const scanned = event("ios.nfc", { tag: "Desk tag" });
    expect(nfcTrigger.matches!({ tag: "desk" }, scanned)).toBe(true);
    expect(nfcTrigger.matches!({ tag: "car" }, scanned)).toBe(false);
  });

  it("filters focus by name and on/off", () => {
    const focus = event("ios.focus_changed", { focus: "Work", on: true });
    expect(focusChangedTrigger.matches!({}, focus)).toBe(true);
    expect(focusChangedTrigger.matches!({ focus: "work" }, focus)).toBe(true);
    expect(focusChangedTrigger.matches!({ on: true }, focus)).toBe(true);
    expect(focusChangedTrigger.matches!({ on: false }, focus)).toBe(false);
    expect(focusChangedTrigger.matches!({ focus: "Sleep" }, focus)).toBe(false);
  });

  it("matches manual by exact name, ignoring case", () => {
    const tapped = event("ios.manual", { name: "Log expense" });
    const config = manualConfigSchema.parse({ name: "log EXPENSE" });
    expect(manualTrigger.matches!(config, tapped)).toBe(true);

    const other = manualConfigSchema.parse({ name: "Log water" });
    expect(manualTrigger.matches!(other, tapped)).toBe(false);
  });
});

describe("ios.battery_level and ios.charger", () => {
  it("matches below/above thresholds", () => {
    const low = event("ios.battery_level", { level: 15, charging: false });
    const high = event("ios.battery_level", { level: 95, charging: true });

    const below = batteryLevelConfigSchema.parse({ below: 20 });
    expect(batteryLevelTrigger.matches!(below, low)).toBe(true);
    expect(batteryLevelTrigger.matches!(below, high)).toBe(false);

    const above = batteryLevelConfigSchema.parse({ above: 80 });
    expect(batteryLevelTrigger.matches!(above, high)).toBe(true);
    expect(batteryLevelTrigger.matches!(above, low)).toBe(false);
  });

  it("treats below+above as an out-of-band alert", () => {
    const config = batteryLevelConfigSchema.parse({ below: 20, above: 80 });
    expect(
      batteryLevelTrigger.matches!(
        config,
        event("ios.battery_level", { level: 10 }),
      ),
    ).toBe(true);
    expect(
      batteryLevelTrigger.matches!(
        config,
        event("ios.battery_level", { level: 90 }),
      ),
    ).toBe(true);
    expect(
      batteryLevelTrigger.matches!(
        config,
        event("ios.battery_level", { level: 50 }),
      ),
    ).toBe(false);
  });

  it("requires at least one threshold", () => {
    expect(batteryLevelConfigSchema.safeParse({}).success).toBe(false);
    expect(batteryLevelConfigSchema.safeParse({ below: 0 }).success).toBe(false);
    expect(batteryLevelConfigSchema.safeParse({ above: 101 }).success).toBe(false);
  });

  it("hydrates level, charging and at", async () => {
    await expect(
      batteryLevelTrigger.hydrate(
        event("ios.battery_level", { level: 18, charging: true }),
        {} as never,
      ),
    ).resolves.toEqual({
      level: 18,
      charging: true,
      at: "2026-06-01T10:15:00.000Z",
    });

    await expect(
      batteryLevelTrigger.hydrate(event("ios.battery_level", { level: 18 }), {} as never),
    ).resolves.toEqual({
      level: 18,
      charging: false,
      at: "2026-06-01T10:15:00.000Z",
    });
  });

  it("filters charger events by connected", () => {
    const connected = event("ios.charger", { connected: true });
    const unplugged = event("ios.charger", { connected: false });

    expect(
      chargerTrigger.matches!(chargerConfigSchema.parse({ connected: true }), connected),
    ).toBe(true);
    expect(
      chargerTrigger.matches!(chargerConfigSchema.parse({ connected: true }), unplugged),
    ).toBe(false);
    expect(
      chargerTrigger.matches!(chargerConfigSchema.parse({ connected: false }), unplugged),
    ).toBe(true);
  });

  it("hydrates charger connected and at", async () => {
    await expect(
      chargerTrigger.hydrate(event("ios.charger", { connected: false }), {} as never),
    ).resolves.toEqual({
      connected: false,
      at: "2026-06-01T10:15:00.000Z",
    });
  });
});

describe("ios.shared", () => {
  it("always matches and hydrates text, url and title", async () => {
    const shared = event("ios.shared", {
      text: "quote",
      url: "https://example.com",
      title: "Example",
    });
    expect(sharedTrigger.matches!({}, shared)).toBe(true);
    await expect(sharedTrigger.hydrate(shared, {} as never)).resolves.toEqual({
      text: "quote",
      url: "https://example.com",
      title: "Example",
      at: "2026-06-01T10:15:00.000Z",
    });
  });
});
