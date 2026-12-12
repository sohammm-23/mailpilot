import type { gmail_v1 } from "googleapis";
import { vi } from "vitest";

import type { GoogleServices } from "@/lib/integrations/google-services";
import type { ConnectionKind, StepContext } from "@/lib/workflow/types";

type Mock = ReturnType<typeof vi.fn>;

export type GmailMocks = {
  messagesGet: Mock;
  messagesList: Mock;
  messagesModify: Mock;
  messagesSend: Mock;
  messagesTrash: Mock;
  messagesUntrash: Mock;
  attachmentsGet: Mock;
  labelsList: Mock;
  labelsCreate: Mock;
  draftsCreate: Mock;
  draftsDelete: Mock;
  draftsGet: Mock;
  draftsSend: Mock;
  threadsGet: Mock;
};

export function asGmail(overrides: Partial<GmailMocks> = {}): {
  gmail: gmail_v1.Gmail;
  mocks: GmailMocks;
} {
  const mocks: GmailMocks = {
    messagesGet: overrides.messagesGet ?? vi.fn(),
    messagesList: overrides.messagesList ?? vi.fn(),
    messagesModify: overrides.messagesModify ?? vi.fn(),
    messagesSend: overrides.messagesSend ?? vi.fn(),
    messagesTrash: overrides.messagesTrash ?? vi.fn(),
    messagesUntrash: overrides.messagesUntrash ?? vi.fn(),
    attachmentsGet: overrides.attachmentsGet ?? vi.fn(),
    labelsList: overrides.labelsList ?? vi.fn(),
    labelsCreate: overrides.labelsCreate ?? vi.fn(),
    draftsCreate: overrides.draftsCreate ?? vi.fn(),
    draftsDelete: overrides.draftsDelete ?? vi.fn(),
    draftsGet: overrides.draftsGet ?? vi.fn(),
    draftsSend: overrides.draftsSend ?? vi.fn(),
    threadsGet: overrides.threadsGet ?? vi.fn(),
  };

  const gmail = {
    users: {
      messages: {
        get: mocks.messagesGet,
        list: mocks.messagesList,
        modify: mocks.messagesModify,
        send: mocks.messagesSend,
        trash: mocks.messagesTrash,
        untrash: mocks.messagesUntrash,
        attachments: { get: mocks.attachmentsGet },
      },
      labels: { list: mocks.labelsList, create: mocks.labelsCreate },
      drafts: {
        create: mocks.draftsCreate,
        delete: mocks.draftsDelete,
        get: mocks.draftsGet,
        send: mocks.draftsSend,
      },
      threads: { get: mocks.threadsGet },
    },
  } as unknown as gmail_v1.Gmail;

  return { gmail, mocks };
}

export function b64(text: string): string {
  return Buffer.from(text, "utf8").toString("base64url");
}

export function contextWithGmail(
  gmail: gmail_v1.Gmail,
  now = new Date("2026-12-15T12:00:00Z"),
  options: { triggerType?: string; actionLogId?: string } = {},
): StepContext {
  const services: Partial<GoogleServices> = { gmail };
  return {
    userId: "user-1",
    automationId: "auto-1",
    eventId: "event-1",
    triggerType: options.triggerType,
    actionLogId: options.actionLogId,
    getLlm: () => Promise.reject(new Error("LLM is not available in tests")),
    get: async <T>(connection: ConnectionKind): Promise<T> => {
      if (connection !== "google") {
        throw new Error(`Unexpected connection "${connection}"`);
      }
      return services as T;
    },
    now: () => now,
    dryRun: false,
  };
}

/** A full-format message with plain-text body and the given headers. */
export function messageFixture(overrides: {
  id?: string;
  threadId?: string;
  headers?: Record<string, string>;
  body?: string;
  labelIds?: string[];
  parts?: gmail_v1.Schema$MessagePart[];
  internalDate?: number;
  snippet?: string;
}): gmail_v1.Schema$Message {
  const headers = Object.entries(overrides.headers ?? {}).map(
    ([name, value]) => ({ name, value }),
  );
  return {
    id: overrides.id ?? "msg-1",
    threadId: overrides.threadId ?? "thread-1",
    internalDate: String(
      overrides.internalDate ?? Date.UTC(2026, 11, 15, 10, 0, 0),
    ),
    snippet: overrides.snippet ?? "snippet",
    labelIds: overrides.labelIds ?? ["INBOX"],
    payload: {
      mimeType: "text/plain",
      headers,
      body: overrides.body !== undefined ? { data: b64(overrides.body) } : {},
      parts: overrides.parts,
    },
  };
}
