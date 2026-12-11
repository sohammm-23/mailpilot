import { describe, expect, it } from "vitest";

import type { JsonObject, TriggerEvent } from "@/lib/workflow/types";

import {
  appClosedTrigger,
  appOpenedTrigger,
  arrivedTrigger,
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
