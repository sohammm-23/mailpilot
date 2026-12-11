import { beforeEach, describe, expect, it, vi } from "vitest";

import { POST as subscribe } from "@/app/api/push/subscribe/route";
import { DELETE as unsubscribe } from "@/app/api/push/unsubscribe/route";
import { getCurrentSession } from "@/lib/session";
import {
  deletePushSubscription,
  savePushSubscription,
} from "@/lib/push/store";

vi.mock("@/lib/session", () => ({
  getCurrentSession: vi.fn(),
}));

vi.mock("@/lib/push/store", () => ({
  savePushSubscription: vi.fn(),
  deletePushSubscription: vi.fn(),
}));

const session = vi.mocked(getCurrentSession);
const save = vi.mocked(savePushSubscription);
const remove = vi.mocked(deletePushSubscription);

const VALID_SUBSCRIPTION = {
  endpoint: "https://fcm.googleapis.com/fcm/send/abc123",
  expirationTime: null,
  keys: {
    p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM",
    auth: "tBHItJI5svbpez7KI4CCXg",
  },
};

function post(body: unknown, init: RequestInit = {}): Request {
  return new Request("http://localhost/api/push/subscribe", {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": "TestBrowser/1.0" },
    body: typeof body === "string" ? body : JSON.stringify(body),
    ...init,
  });
}

function del(body: unknown, url = "http://localhost/api/push/unsubscribe"): Request {
  return new Request(url, {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  session.mockResolvedValue({ user: { id: "user-1" } } as never);
  save.mockResolvedValue(undefined);
  remove.mockResolvedValue(1);
});

describe("POST /api/push/subscribe", () => {
  it("rejects signed-out requests", async () => {
    session.mockResolvedValue(null as never);
    const response = await subscribe(post(VALID_SUBSCRIPTION));
    expect(response.status).toBe(401);
    expect(save).not.toHaveBeenCalled();
  });

  it("rejects invalid JSON", async () => {
    const response = await subscribe(post("{not json"));
    expect(response.status).toBe(400);
    expect(save).not.toHaveBeenCalled();
  });

  it.each([
    ["missing endpoint", { keys: VALID_SUBSCRIPTION.keys }],
    ["http endpoint", { ...VALID_SUBSCRIPTION, endpoint: "http://example.com/x" }],
    ["not a URL", { ...VALID_SUBSCRIPTION, endpoint: "not-a-url" }],
    ["missing keys", { endpoint: VALID_SUBSCRIPTION.endpoint }],
    ["empty p256dh", { ...VALID_SUBSCRIPTION, keys: { p256dh: "", auth: "x" } }],
  ])("rejects %s", async (_label, body) => {
    const response = await subscribe(post(body));
    expect(response.status).toBe(400);
    expect(save).not.toHaveBeenCalled();
  });

  it("stores a valid subscription for the signed-in user", async () => {
    const response = await subscribe(post(VALID_SUBSCRIPTION));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });

    expect(save).toHaveBeenCalledWith({
      userId: "user-1",
      subscription: VALID_SUBSCRIPTION,
      userAgent: "TestBrowser/1.0",
    });
  });
});

describe("DELETE /api/push/unsubscribe", () => {
  it("rejects signed-out requests", async () => {
    session.mockResolvedValue(null as never);
    const response = await unsubscribe(
      del({ endpoint: VALID_SUBSCRIPTION.endpoint }),
    );
    expect(response.status).toBe(401);
    expect(remove).not.toHaveBeenCalled();
  });

  it("requires a valid endpoint", async () => {
    expect(
      (await unsubscribe(del({ endpoint: "not-a-url" }))).status,
    ).toBe(400);
    expect((await unsubscribe(del({}))).status).toBe(400);
    expect(remove).not.toHaveBeenCalled();
  });

  it("removes the endpoint from the JSON body", async () => {
    const response = await unsubscribe(
      del({ endpoint: VALID_SUBSCRIPTION.endpoint }),
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true, removed: 1 });
    expect(remove).toHaveBeenCalledWith("user-1", VALID_SUBSCRIPTION.endpoint);
  });

  it("accepts the endpoint as a query parameter", async () => {
    const response = await unsubscribe(
      new Request(
        `http://localhost/api/push/unsubscribe?endpoint=${encodeURIComponent(VALID_SUBSCRIPTION.endpoint)}`,
        { method: "DELETE" },
      ),
    );
    expect(response.status).toBe(200);
    expect(remove).toHaveBeenCalledWith("user-1", VALID_SUBSCRIPTION.endpoint);
  });
});
