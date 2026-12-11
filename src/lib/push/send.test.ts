import { beforeEach, describe, expect, it, vi } from "vitest";
import { sendNotification } from "web-push";

import {
  MAX_PUSH_PAYLOAD_BYTES,
  PushNotConfiguredError,
  buildPushPayload,
  createPushSenderDeps,
  isGoneSubscriptionError,
  sendPushToUser,
  type PushSenderDeps,
} from "./send";

vi.mock("web-push", () => ({
  sendNotification: vi.fn(),
}));

const sendNotificationMock = vi.mocked(sendNotification);

const NOW = new Date("2026-06-01T10:00:00.000Z");

const VAPID = {
  publicKey: "public-key",
  privateKey: "private-key",
  subject: "mailto:test@example.com",
};

const SUBSCRIPTIONS = [
  { endpoint: "https://push.example.com/a", p256dh: "p256-a", auth: "auth-a" },
  { endpoint: "https://push.example.com/b", p256dh: "p256-b", auth: "auth-b" },
];

function deps(overrides: Partial<PushSenderDeps> = {}): Partial<PushSenderDeps> {
  return {
    listSubscriptions: vi.fn(async () => SUBSCRIPTIONS),
    deleteSubscription: vi.fn(async () => {}),
    touchSubscription: vi.fn(async () => {}),
    sendNotification: sendNotificationMock,
    vapidConfig: () => VAPID,
    now: () => NOW,
    logger: { warn: vi.fn() },
    ...overrides,
  };
}

function pushError(statusCode: number): Error {
  return Object.assign(new Error(`push status ${statusCode}`), { statusCode });
}

beforeEach(() => {
  sendNotificationMock.mockReset();
  sendNotificationMock.mockResolvedValue({ statusCode: 201, body: "", headers: {} });
});

describe("buildPushPayload", () => {
  it("includes title, body, url, tag and the default icon", () => {
    const payload = JSON.parse(
      buildPushPayload({
        title: "Expense logged",
        body: "₹349 at Swiggy",
        url: "/activity",
        tag: "expense",
      }),
    );

    expect(payload).toMatchObject({
      title: "Expense logged",
      body: "₹349 at Swiggy",
      url: "/activity",
      tag: "expense",
      icon: "/icons/icon-192.png",
    });
  });

  it("truncates long bodies to stay under 3 KB", () => {
    const payload = buildPushPayload({
      title: "A very long email summary",
      body: "x".repeat(6000),
    });

    expect(Buffer.byteLength(payload, "utf8")).toBeLessThanOrEqual(
      MAX_PUSH_PAYLOAD_BYTES,
    );
    const parsed = JSON.parse(payload) as { body: string };
    expect(parsed.body.length).toBeLessThan(6000);
    expect(parsed.body.endsWith("…")).toBe(true);
  });

  it("stays valid JSON when truncating multi-byte text", () => {
    const payload = buildPushPayload({
      title: "emoji",
      body: "🙂".repeat(1500),
    });
    expect(Buffer.byteLength(payload, "utf8")).toBeLessThanOrEqual(
      MAX_PUSH_PAYLOAD_BYTES,
    );
    expect(() => JSON.parse(payload)).not.toThrow();
  });
});

describe("sendPushToUser", () => {
  it("sends to every subscription and records last used", async () => {
    const touchSubscription = vi.fn(async () => {});
    const result = await sendPushToUser(
      "user-1",
      { title: "Hi", body: "There", url: "/automations" },
      deps({ touchSubscription }),
    );

    expect(result).toEqual({ sent: 2, failed: 0 });
    expect(sendNotificationMock).toHaveBeenCalledTimes(2);
    expect(touchSubscription).toHaveBeenCalledTimes(2);
    expect(touchSubscription).toHaveBeenCalledWith(
      "user-1",
      "https://push.example.com/a",
      NOW,
    );

    const [subscription, payload, options] = sendNotificationMock.mock.calls[0]!;
    expect(subscription).toEqual({
      endpoint: "https://push.example.com/a",
      keys: { p256dh: "p256-a", auth: "auth-a" },
    });
    expect(JSON.parse(payload as string).title).toBe("Hi");
    expect(options).toMatchObject({ TTL: 3600, vapidDetails: VAPID });
  });

  it("deletes subscriptions the push service reports as gone (404/410)", async () => {
    sendNotificationMock
      .mockRejectedValueOnce(pushError(410))
      .mockRejectedValueOnce(pushError(404));
    const deleteSubscription = vi.fn(async () => {});

    const result = await sendPushToUser(
      "user-1",
      { title: "Hi", body: "There" },
      deps({ deleteSubscription }),
    );

    expect(result).toEqual({ sent: 0, failed: 2 });
    expect(deleteSubscription).toHaveBeenCalledTimes(2);
    expect(deleteSubscription).toHaveBeenCalledWith(
      "user-1",
      "https://push.example.com/a",
    );
  });

  it("keeps subscriptions on transient errors", async () => {
    sendNotificationMock
      .mockResolvedValueOnce({ statusCode: 201, body: "", headers: {} })
      .mockRejectedValueOnce(pushError(500));
    const deleteSubscription = vi.fn(async () => {});
    const logger = { warn: vi.fn() };

    const result = await sendPushToUser(
      "user-1",
      { title: "Hi", body: "There" },
      deps({ deleteSubscription, logger }),
    );

    expect(result).toEqual({ sent: 1, failed: 1 });
    expect(deleteSubscription).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith("push delivery failed", {
      statusCode: 500,
    });
  });

  it("returns zero counts when the user has no devices", async () => {
    const result = await sendPushToUser(
      "user-1",
      { title: "Hi", body: "There" },
      deps({ listSubscriptions: vi.fn(async () => []) }),
    );

    expect(result).toEqual({ sent: 0, failed: 0 });
    expect(sendNotificationMock).not.toHaveBeenCalled();
  });

  it("throws PushNotConfiguredError without VAPID keys", async () => {
    await expect(
      sendPushToUser(
        "user-1",
        { title: "Hi", body: "There" },
        deps({ vapidConfig: () => null }),
      ),
    ).rejects.toBeInstanceOf(PushNotConfiguredError);
  });

  it("does not fail the whole send when deleting an expired row fails", async () => {
    sendNotificationMock.mockRejectedValueOnce(pushError(410));
    const logger = { warn: vi.fn() };
    const deleteSubscription = vi.fn(async () => {
      throw new Error("db down");
    });

    const result = await sendPushToUser(
      "user-1",
      { title: "Hi", body: "There" },
      deps({
        listSubscriptions: vi.fn(async () => [SUBSCRIPTIONS[0]!]),
        deleteSubscription,
        logger,
      }),
    );

    expect(result).toEqual({ sent: 0, failed: 1 });
    expect(logger.warn).toHaveBeenCalledWith(
      "could not delete an expired push subscription",
      { error: "db down" },
    );
  });
});

describe("helpers", () => {
  it("detects gone subscriptions by HTTP status", () => {
    expect(isGoneSubscriptionError({ statusCode: 410 })).toBe(true);
    expect(isGoneSubscriptionError({ statusCode: 404 })).toBe(true);
    expect(isGoneSubscriptionError({ statusCode: 500 })).toBe(false);
    expect(isGoneSubscriptionError(new Error("network"))).toBe(false);
    expect(isGoneSubscriptionError(null)).toBe(false);
  });

  it("fills in defaults without losing overrides", () => {
    const listSubscriptions = vi.fn(async () => []);
    const resolved = createPushSenderDeps({ listSubscriptions });
    expect(resolved.listSubscriptions).toBe(listSubscriptions);
    expect(typeof resolved.sendNotification).toBe("function");
  });
});
