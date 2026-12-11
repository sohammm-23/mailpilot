import { describe, expect, it, vi } from "vitest";

import { iosIntegration } from "@/lib/integrations/ios";
import { createIosCommandCollector } from "@/lib/ios/commands";
import { createRateLimiter } from "@/lib/ios/rate-limit";
import {
  createToken,
  type IosTokenRow,
  type IosTokenStore,
  type NewIosToken,
} from "@/lib/ios/tokens";
import { createRegistry } from "@/lib/workflow/registry";
import type {
  JsonObject,
  TriggerEvent,
  Workflow,
  WorkflowRunResult,
} from "@/lib/workflow/types";

import {
  handleIosEvent,
  type IosStoredAutomation,
  type IosWebhookDeps,
} from "./webhook";

const NOW = new Date("2026-06-01T10:15:00.000Z");

type StoredRow = IosTokenRow & { tokenHash: string };

function publicRow(row: StoredRow): IosTokenRow {
  return {
    id: row.id,
    userId: row.userId,
    label: row.label,
    createdAt: row.createdAt,
    lastUsedAt: row.lastUsedAt,
    revokedAt: row.revokedAt,
  };
}

function memoryStore() {
  const rows: StoredRow[] = [];
  const store: IosTokenStore = {
    async insert(input: NewIosToken) {
      const row: StoredRow = {
        id: `token-${rows.length + 1}`,
        userId: input.userId,
        label: input.label,
        createdAt: input.createdAt,
        lastUsedAt: null,
        revokedAt: null,
        tokenHash: input.tokenHash,
      };
      rows.push(row);
      return publicRow(row);
    },
    async findByHash(tokenHash) {
      const row = rows.find((candidate) => candidate.tokenHash === tokenHash);
      return row
        ? { id: row.id, userId: row.userId, revokedAt: row.revokedAt }
        : null;
    },
    async touchLastUsed(id, at) {
      const row = rows.find((candidate) => candidate.id === id);
      if (row) row.lastUsedAt = at;
    },
    async revoke(userId, id, at) {
      const row = rows.find(
        (candidate) =>
          candidate.id === id &&
          candidate.userId === userId &&
          !candidate.revokedAt,
      );
      if (!row) return false;
      row.revokedAt = at;
      return true;
    },
    async list(userId) {
      return rows
        .filter((row) => row.userId === userId)
        .map(publicRow);
    },
  };
  return store;
}

async function tokenFor(store: IosTokenStore, userId = "user-1") {
  const { token } = await createToken(store, userId, "test phone", {
    now: () => NOW,
  });
  return token;
}

function workflow(
  triggerType: string,
  config: JsonObject = {},
): Workflow {
  return {
    version: 2,
    trigger: { type: triggerType, config },
    steps: [
      {
        id: "s1",
        type: "ios.show_notification",
        input: { title: "Hi", body: "There" },
      },
    ],
  };
}

function stored(id: string, wf: Workflow): IosStoredAutomation {
  return {
    id,
    userId: "user-1",
    version: 1,
    mode: "auto",
    compiledRule: wf,
  };
}

function completed(): WorkflowRunResult {
  return { status: "completed", steps: [] };
}

function makeDeps(
  store: IosTokenStore,
  overrides: Partial<IosWebhookDeps> = {},
): IosWebhookDeps {
  return {
    store,
    registry: createRegistry([iosIntegration]),
    limiter: createRateLimiter(),
    loadAutomations: async () => [],
    run: async () => completed(),
    enqueue: async () => {},
    now: () => NOW,
    budgetMs: 20_000,
    logger: { warn() {} },
    ...overrides,
  };
}

function request(body: unknown, token?: string): Request {
  return new Request("http://localhost:3000/api/ios/event", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

async function json(response: Response) {
  return (await response.json()) as Record<string, unknown>;
}

type RunFn = IosWebhookDeps["run"];
type EnqueueFn = IosWebhookDeps["enqueue"];

const MESSAGE = {
  type: "message_received",
  sender: "HDFC",
  text: "₹349 debited from your account",
  receivedAt: "2026-06-01T10:15:00Z",
};

describe("iOS webhook auth", () => {
  it("returns 401 without a bearer token", async () => {
    const response = await handleIosEvent(request(MESSAGE), makeDeps(memoryStore()));
    expect(response.status).toBe(401);
    expect(await json(response)).toMatchObject({ ok: false });
  });

  it("returns 401 for an unknown or revoked token", async () => {
    const store = memoryStore();
    const deps = makeDeps(store);

    const unknown = await handleIosEvent(request(MESSAGE, "mp_ios_nope"), deps);
    expect(unknown.status).toBe(401);

    const token = await tokenFor(store);
    await store.revoke("user-1", "token-1", NOW);
    const revoked = await handleIosEvent(request(MESSAGE, token), deps);
    expect(revoked.status).toBe(401);
  });

  it("accepts the owner from the token, not the body", async () => {
    const store = memoryStore();
    const token = await tokenFor(store);
    const seen: TriggerEvent[] = [];

    const response = await handleIosEvent(
      request({ ...MESSAGE, userId: "attacker" }, token),
      makeDeps(store, {
        loadAutomations: async (event) => {
          seen.push(event);
          return [];
        },
      }),
    );

    expect(response.status).toBe(200);
    expect(seen[0]?.userId).toBe("user-1");
    expect(seen[0]?.ref).not.toHaveProperty("userId");
  });
});

describe("iOS webhook body validation", () => {
  const badBodies: unknown[] = [
    {},
    { type: "unknown" },
    { type: "message_received", sender: "HDFC" },
    { type: "manual", name: "" },
    { type: "focus_changed", focus: "Work" },
    { type: "message_received", sender: "HDFC", text: "hi", receivedAt: "soon" },
  ];

  it("returns 400 for each invalid body", async () => {
    const store = memoryStore();
    const token = await tokenFor(store);
    const deps = makeDeps(store);

    for (const body of badBodies) {
      const response = await handleIosEvent(request(body, token), deps);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(await json(response)).toMatchObject({ ok: false });
    }
  });

  it("returns 400 when the body is larger than 16 KB", async () => {
    const store = memoryStore();
    const token = await tokenFor(store);
    const response = await handleIosEvent(
      request({ ...MESSAGE, text: "x".repeat(17_000) }, token),
      makeDeps(store),
    );
    expect(response.status).toBe(400);
  });

  it("returns 400 for invalid JSON", async () => {
    const store = memoryStore();
    const token = await tokenFor(store);
    const response = await handleIosEvent(
      new Request("http://localhost:3000/api/ios/event", {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body: "{not json",
      }),
      makeDeps(store),
    );
    expect(response.status).toBe(400);
  });
});

describe("iOS webhook rate limiting", () => {
  it("returns 429 after 60 requests per token per minute", async () => {
    const store = memoryStore();
    const token = await tokenFor(store);
    const deps = makeDeps(store, {
      limiter: createRateLimiter({ limit: 2, windowMs: 60_000 }),
    });

    expect((await handleIosEvent(request(MESSAGE, token), deps)).status).toBe(200);
    expect((await handleIosEvent(request(MESSAGE, token), deps)).status).toBe(200);
    const limited = await handleIosEvent(request(MESSAGE, token), deps);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBeTruthy();
    expect(await json(limited)).toMatchObject({ ok: false });
  });
});

describe("iOS webhook dispatch", () => {
  it("dedupes a retried message by event id", async () => {
    const store = memoryStore();
    const token = await tokenFor(store);
    const seen: TriggerEvent[] = [];
    const deps = makeDeps(store, {
      loadAutomations: async (event) => {
        seen.push(event);
        return [];
      },
    });

    await handleIosEvent(request(MESSAGE, token), deps);
    await handleIosEvent(request(MESSAGE, token), deps);

    expect(seen).toHaveLength(2);
    expect(seen[0]?.eventId).toBe(seen[1]?.eventId);
  });

  it("checks trigger config matches before running", async () => {
    const store = memoryStore();
    const token = await tokenFor(store);
    const run = vi.fn<RunFn>(async () => completed());

    const response = await handleIosEvent(
      request(MESSAGE, token),
      makeDeps(store, {
        loadAutomations: async () => [
          stored("credit", workflow("ios.message_received", { textContains: ["credited"] })),
          stored("debit", workflow("ios.message_received", { textContains: ["debited"] })),
        ],
        run,
      }),
    );

    expect(response.status).toBe(200);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]?.[0]).toMatchObject({ id: "debit" });
  });

  it("returns commands collected from ios actions", async () => {
    const store = memoryStore();
    const token = await tokenFor(store);

    const response = await handleIosEvent(
      request(MESSAGE, token),
      makeDeps(store, {
        loadAutomations: async () => [
          stored("debit", workflow("ios.message_received", { textContains: ["debited"] })),
        ],
        run: async (_automation, _event, collector) => {
          collector.push({ type: "notification", title: "Expense", body: "₹349" });
          return completed();
        },
      }),
    );

    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body).toMatchObject({ ok: true, ran: 1 });
    expect(body.commands).toEqual([
      { type: "notification", title: "Expense", body: "₹349" },
    ]);
    expect(String(body.message)).toContain("1 iPhone command ready");
  });

  it("says so when nothing matches", async () => {
    const store = memoryStore();
    const token = await tokenFor(store);
    const response = await handleIosEvent(request(MESSAGE, token), makeDeps(store));
    const body = await json(response);
    expect(body).toMatchObject({ ok: true, ran: 0, commands: [] });
    expect(String(body.message)).toContain("No enabled automation matched");
  });

  it("enqueues not-yet-started workflows once the budget runs out", async () => {
    const store = memoryStore();
    const token = await tokenFor(store);
    const enqueue = vi.fn<EnqueueFn>(async () => {});

    const response = await handleIosEvent(
      request(MESSAGE, token),
      makeDeps(store, {
        budgetMs: 10,
        loadAutomations: async () => [
          stored("a1", workflow("ios.message_received")),
          stored("a2", workflow("ios.message_received")),
          stored("a3", workflow("ios.message_received")),
        ],
        run: async (automation, _event, collector: ReturnType<typeof createIosCommandCollector>) => {
          if (automation.id === "a1") {
            collector.push({ type: "speak", text: "done" });
            return completed();
          }
          // a2 never finishes inside the budget.
          return new Promise<WorkflowRunResult>(() => {});
        },
        enqueue,
      }),
    );

    const body = await json(response);
    expect(body).toMatchObject({ ok: true, ran: 1 });
    expect(body.commands).toEqual([{ type: "speak", text: "done" }]);
    // a2 is still running in-process, so only a3 is handed to the queue.
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue.mock.calls[0]?.[0]).toBe("a3");
  });

  it("enqueues everything when the budget is already exhausted", async () => {
    const store = memoryStore();
    const token = await tokenFor(store);
    const enqueue = vi.fn<EnqueueFn>(async () => {});
    const run = vi.fn<RunFn>(async () => completed());

    const response = await handleIosEvent(
      request(MESSAGE, token),
      makeDeps(store, {
        budgetMs: 0,
        loadAutomations: async () => [
          stored("a1", workflow("ios.message_received")),
          stored("a2", workflow("ios.message_received")),
        ],
        run,
        enqueue,
      }),
    );

    expect(await json(response)).toMatchObject({ ok: true, ran: 0, commands: [] });
    expect(run).not.toHaveBeenCalled();
    expect(enqueue).toHaveBeenCalledTimes(2);
  });

  it("queues a retry when a run throws", async () => {
    const store = memoryStore();
    const token = await tokenFor(store);
    const enqueue = vi.fn<EnqueueFn>(async () => {});

    const response = await handleIosEvent(
      request(MESSAGE, token),
      makeDeps(store, {
        loadAutomations: async () => [
          stored("a1", workflow("ios.message_received")),
        ],
        run: async () => {
          throw new Error("LLM rate limited");
        },
        enqueue,
      }),
    );

    expect(response.status).toBe(200);
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue.mock.calls[0]?.[0]).toBe("a1");
  });
});
