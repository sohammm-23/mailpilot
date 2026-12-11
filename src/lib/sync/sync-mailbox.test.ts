import type { gmail_v1 } from "googleapis";
import { describe, expect, it, vi } from "vitest";

import {
  EXCLUDED_LABEL_IDS,
  MESSAGE_TTL_MS,
  type PersistedMessage,
  type SyncMailboxDeps,
  syncMailbox,
} from "@/lib/sync/sync-mailbox";
import type { TriggerEvent } from "@/lib/workflow/types";

const NOW = new Date("2026-02-01T12:00:00.000Z");
const USER_ID = "user-1";

function b64(text: string): string {
  return Buffer.from(text, "utf8").toString("base64url");
}

function gmailMessage(
  id: string,
  options: {
    labels?: string[];
    body?: string;
    threadId?: string;
    internalDate?: string;
  } = {},
): gmail_v1.Schema$Message {
  return {
    id,
    threadId: options.threadId ?? `thread-${id}`,
    internalDate: options.internalDate ?? String(Date.UTC(2026, 0, 31)),
    snippet: `snippet for ${id}`,
    labelIds: options.labels ?? ["INBOX", "UNREAD"],
    payload: {
      mimeType: "text/plain",
      headers: [
        { name: "From", value: `Sender <sender-${id}@example.com>` },
        { name: "To", value: "me@example.com" },
        { name: "Subject", value: `Subject ${id}` },
      ],
      body: { data: b64(options.body ?? `body ${id}`) },
    },
  };
}

type FakeGmailOptions = {
  profileHistoryId?: string;
  historyPages?: gmail_v1.Schema$ListHistoryResponse[];
  messages?: Record<string, gmail_v1.Schema$Message>;
  historyError?: unknown;
};

function fakeGmail(options: FakeGmailOptions): {
  gmail: gmail_v1.Gmail;
  historyList: ReturnType<typeof vi.fn>;
  messagesGet: ReturnType<typeof vi.fn>;
  getProfile: ReturnType<typeof vi.fn>;
} {
  const pages = options.historyPages ?? [];
  let pageIndex = 0;

  const historyList = vi.fn(async () => {
    if (options.historyError) throw options.historyError;
    const data = pages[pageIndex] ?? { history: [], historyId: "0" };
    pageIndex += 1;
    return { data };
  });

  const messagesGet = vi.fn(
    async (params: gmail_v1.Params$Resource$Users$Messages$Get) => {
      const message = params.id ? options.messages?.[params.id] : undefined;
      if (!message) {
        throw Object.assign(new Error(`Message ${params.id} not found`), {
          code: 404,
        });
      }
      return { data: message };
    },
  );

  const getProfile = vi.fn(async () => ({
    data: { emailAddress: "me@example.com", historyId: options.profileHistoryId },
  }));

  const gmail = {
    users: {
      getProfile,
      history: { list: historyList },
      messages: { get: messagesGet },
    },
  } as unknown as gmail_v1.Gmail;

  return { gmail, historyList, messagesGet, getProfile };
}

function historyResponse(
  ids: string[],
  historyId: string,
  overrides: Partial<gmail_v1.Schema$ListHistoryResponse> = {},
): gmail_v1.Schema$ListHistoryResponse {
  return {
    history: [
      {
        id: historyId,
        messagesAdded: ids.map((id) => ({ message: { id } })),
      },
    ],
    historyId,
    ...overrides,
  };
}

type Harness = {
  deps: SyncMailboxDeps;
  upserts: PersistedMessage[];
  enqueues: Array<{
    data: TriggerEvent;
    options: { singletonKey: string };
  }>;
  saved: Array<{ userId: string; historyId: string; syncedAt: Date }>;
  warnings: Array<{ message: string; context?: Record<string, unknown> }>;
};

function harness(
  gmail: gmail_v1.Gmail,
  storedHistoryId: string | null,
): Harness {
  const upserts: PersistedMessage[] = [];
  const enqueues: Harness["enqueues"] = [];
  const saved: Harness["saved"] = [];
  const warnings: Harness["warnings"] = [];

  const deps: SyncMailboxDeps = {
    gmail,
    getHistoryId: vi.fn(async () => storedHistoryId),
    saveSyncState: vi.fn(async (userId, state) => {
      saved.push({ userId, ...state });
    }),
    upsertMessage: vi.fn(async (message) => {
      upserts.push(message);
    }),
    enqueueEvent: vi.fn(async (data, options) => {
      enqueues.push({ data, options });
    }),
    now: () => NOW,
    logger: {
      warn: (message, context) => {
        warnings.push({ message, context });
      },
    },
  };

  return { deps, upserts, enqueues, saved, warnings };
}

describe("syncMailbox", () => {
  it("records the current historyId on first sync without touching the backlog", async () => {
    const { gmail, historyList, messagesGet } = fakeGmail({
      profileHistoryId: "900",
    });
    const { deps, upserts, enqueues, saved } = harness(gmail, null);

    const result = await syncMailbox(USER_ID, deps);

    expect(result).toEqual({
      processed: 0,
      skipped: 0,
      failed: 0,
      historyId: "900",
    });
    expect(historyList).not.toHaveBeenCalled();
    expect(messagesGet).not.toHaveBeenCalled();
    expect(upserts).toHaveLength(0);
    expect(enqueues).toHaveLength(0);
    expect(saved).toEqual([
      { userId: USER_ID, historyId: "900", syncedAt: NOW },
    ]);
  });

  it("stores and queues new inbound messages, skipping SPAM", async () => {
    const { gmail } = fakeGmail({
      historyPages: [historyResponse(["m1", "m2"], "200")],
      messages: {
        m1: gmailMessage("m1", { body: "a super secret body" }),
        m2: gmailMessage("m2", { labels: ["SPAM"] }),
      },
    });
    const { deps, upserts, enqueues, saved } = harness(gmail, "100");

    const result = await syncMailbox(USER_ID, deps);

    expect(result).toEqual({
      processed: 1,
      skipped: 1,
      failed: 0,
      historyId: "200",
    });

    expect(upserts).toHaveLength(1);
    expect(upserts[0]).toEqual({
      userId: USER_ID,
      gmailId: "m1",
      threadId: "thread-m1",
      fromAddress: "sender-m1@example.com",
      toAddress: "me@example.com",
      subject: "Subject m1",
      snippet: "snippet for m1",
      labelIds: ["INBOX", "UNREAD"],
      hasAttachment: false,
      receivedAt: new Date(Date.UTC(2026, 0, 31)),
      expiresAt: new Date(NOW.getTime() + MESSAGE_TTL_MS),
    });

    // Bodies are evaluation-only and must never reach the database layer.
    expect(Object.keys(upserts[0])).not.toContain("bodyText");
    expect(JSON.stringify(upserts)).not.toContain("a super secret body");

    expect(enqueues).toEqual([
      {
        data: {
          userId: USER_ID,
          triggerType: "gmail.new_email",
          eventId: "m1",
          ref: { gmailId: "m1" },
          occurredAt: new Date(Date.UTC(2026, 0, 31)).toISOString(),
        },
        options: { singletonKey: `${USER_ID}:m1` },
      },
    ]);
    expect(saved).toEqual([
      { userId: USER_ID, historyId: "200", syncedAt: NOW },
    ]);
  });

  it("de-duplicates message ids reported more than once", async () => {
    const { gmail, messagesGet } = fakeGmail({
      historyPages: [historyResponse(["m1", "m1", "m1"], "200")],
      messages: { m1: gmailMessage("m1") },
    });
    const { deps, upserts, enqueues } = harness(gmail, "100");

    const result = await syncMailbox(USER_ID, deps);

    expect(result.processed).toBe(1);
    expect(messagesGet).toHaveBeenCalledTimes(1);
    expect(upserts).toHaveLength(1);
    expect(enqueues).toHaveLength(1);
  });

  it("skips every excluded system label", async () => {
    const messages: Record<string, gmail_v1.Schema$Message> = {};
    const ids: string[] = [];
    for (const label of EXCLUDED_LABEL_IDS) {
      const id = `m-${label}`;
      ids.push(id);
      messages[id] = gmailMessage(id, { labels: [label] });
    }

    const { gmail } = fakeGmail({
      historyPages: [historyResponse(ids, "200")],
      messages,
    });
    const { deps, upserts, enqueues } = harness(gmail, "100");

    const result = await syncMailbox(USER_ID, deps);

    expect(result.processed).toBe(0);
    expect(result.skipped).toBe(EXCLUDED_LABEL_IDS.size);
    expect(upserts).toHaveLength(0);
    expect(enqueues).toHaveLength(0);
  });

  it("resets to the current historyId when Gmail history is too old", async () => {
    const { gmail, messagesGet, getProfile } = fakeGmail({
      profileHistoryId: "999",
      historyError: Object.assign(new Error("Not Found"), { code: 404 }),
    });
    const { deps, upserts, enqueues, saved, warnings } = harness(
      gmail,
      "1",
    );

    const result = await syncMailbox(USER_ID, deps);

    expect(result).toEqual({
      processed: 0,
      skipped: 0,
      failed: 0,
      historyId: "999",
    });
    expect(getProfile).toHaveBeenCalledTimes(1);
    expect(messagesGet).not.toHaveBeenCalled();
    expect(upserts).toHaveLength(0);
    expect(enqueues).toHaveLength(0);
    expect(saved).toEqual([
      { userId: USER_ID, historyId: "999", syncedAt: NOW },
    ]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0].message).toMatch(/too old/i);
  });

  it("counts messages that disappear mid-sync as failed and continues", async () => {
    const { gmail } = fakeGmail({
      historyPages: [historyResponse(["missing", "m1"], "200")],
      messages: { m1: gmailMessage("m1") },
    });
    const { deps, upserts, saved, warnings } = harness(gmail, "100");

    const result = await syncMailbox(USER_ID, deps);

    expect(result).toEqual({
      processed: 1,
      skipped: 0,
      failed: 1,
      historyId: "200",
    });
    expect(upserts).toHaveLength(1);
    expect(warnings).toHaveLength(1);
    expect(saved[0]).toEqual({
      userId: USER_ID,
      historyId: "200",
      syncedAt: NOW,
    });
  });

  it("advances the historyId even when no messages were added", async () => {
    const { gmail } = fakeGmail({
      historyPages: [{ history: [], historyId: "201" }],
    });
    const { deps, saved } = harness(gmail, "200");

    const result = await syncMailbox(USER_ID, deps);

    expect(result).toEqual({
      processed: 0,
      skipped: 0,
      failed: 0,
      historyId: "201",
    });
    expect(saved).toEqual([
      { userId: USER_ID, historyId: "201", syncedAt: NOW },
    ]);
  });
});
