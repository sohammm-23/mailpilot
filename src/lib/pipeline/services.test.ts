import type { gmail_v1 } from "googleapis";
import { describe, expect, it, vi } from "vitest";

import { LLMRateLimitError } from "@/lib/llm";
import type { LLMProvider } from "@/lib/llm/types";
import type { CompiledRule } from "@/lib/engine";

import { runDryRun } from "./services";
import type { AnswerCache } from "./semantic";

const USER_ID = "user-1";

function b64(text: string): string {
  return Buffer.from(text, "utf8").toString("base64url");
}

function rawMessage(
  id: string,
  from: string,
  labels: string[] = ["INBOX", "UNREAD"],
): gmail_v1.Schema$Message {
  return {
    id,
    threadId: `thread-${id}`,
    internalDate: String(Date.UTC(2026, 11, 1)),
    snippet: `snippet ${id}`,
    labelIds: labels,
    payload: {
      mimeType: "text/plain",
      headers: [
        { name: "From", value: from },
        { name: "To", value: "me@example.com" },
        { name: "Subject", value: `Subject ${id}` },
      ],
      body: { data: b64(`body ${id}`) },
    },
  };
}

function fakeGmail(
  messages: gmail_v1.Schema$Message[],
  labels: gmail_v1.Schema$Label[] = [],
) {
  const byId = new Map(messages.map((message) => [message.id, message]));
  const messagesList = vi.fn(
    async (params: gmail_v1.Params$Resource$Users$Messages$List) => ({
      data: {
        messages: messages
          .slice(0, params.maxResults ?? messages.length)
          .map((message) => ({ id: message.id })),
      },
    }),
  );
  const messagesGet = vi.fn(
    async (params: gmail_v1.Params$Resource$Users$Messages$Get) => {
      const message = params.id ? byId.get(params.id) : undefined;
      if (!message) throw new Error(`message ${params.id} not found`);
      return { data: message };
    },
  );
  const messagesModify = vi.fn(async () => ({ data: {} }));
  const labelsList = vi.fn(async () => ({ data: { labels } }));

  const gmail = {
    users: {
      messages: {
        list: messagesList,
        get: messagesGet,
        modify: messagesModify,
      },
      labels: { list: labelsList },
    },
  } as unknown as gmail_v1.Gmail;

  return { gmail, messagesList, messagesGet, messagesModify, labelsList };
}

function fakeLlm(
  response: Record<string, boolean> = { "1": true },
): LLMProvider & { calls: number } {
  const provider = {
    id: "fake",
    calls: 0,
    async generateJSON<T>(opts: {
      schema: import("zod").ZodType<T>;
    }): Promise<T> {
      provider.calls += 1;
      return opts.schema.parse(response);
    },
  };
  return provider;
}

const passthroughCache: AnswerCache = (_userId, _gmailId, _question, compute) =>
  compute();

function fromDomainRule(domain = "acme.com"): CompiledRule {
  return {
    trigger: { type: "new_email" },
    conditions: { all: [{ type: "from_domain", value: domain }] },
    actions: [{ type: "star" }],
  };
}

describe("runDryRun", () => {
  it("reports matches with reasons and human-readable actions", async () => {
    const { gmail, messagesModify } = fakeGmail([
      rawMessage("m1", "Ana <ana@acme.com>"),
      rawMessage("m2", "Sam <sam@other.com>"),
    ]);
    const llm = fakeLlm();

    const result = await runDryRun(USER_ID, fromDomainRule(), {
      gmail,
      llm,
      limit: 25,
      cache: passthroughCache,
    });

    expect(result.scanned).toBe(2);
    expect(result.skipped).toBe(0);
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0]).toMatchObject({
      gmailId: "m1",
      from: "Ana <ana@acme.com>",
      subject: "Subject m1",
      actions: ["star the email"],
    });
    expect(result.matches[0].reasons[0]).toContain("from domain matches");
    // Dry runs never execute actions.
    expect(messagesModify).not.toHaveBeenCalled();
  });

  it("matches has_label by label name using the Gmail label index", async () => {
    const { gmail } = fakeGmail(
      [rawMessage("m1", "Ana <ana@acme.com>", ["INBOX", "Label_42"])],
      [{ id: "Label_42", name: "Finance", type: "user" }],
    );

    const result = await runDryRun(
      USER_ID,
      {
        trigger: { type: "new_email" },
        conditions: { all: [{ type: "has_label", label: "finance" }] },
        actions: [{ type: "star" }],
      },
      { gmail, llm: fakeLlm(), limit: 25, cache: passthroughCache },
    );

    expect(result.matches).toHaveLength(1);
    expect(result.matches[0].reasons[0]).toContain('label "finance" is present');
  });

  it("counts an email whose semantic check hit an LLM limit as skipped", async () => {
    const { gmail } = fakeGmail([rawMessage("m1", "Ana <ana@acme.com>")]);
    const failing = {
      id: "failing",
      async generateJSON<T>(): Promise<T> {
        throw new LLMRateLimitError("quota exceeded");
      },
    } satisfies LLMProvider;

    const result = await runDryRun(
      USER_ID,
      {
        trigger: { type: "new_email" },
        conditions: {
          all: [{ type: "semantic", question: "Is this an invoice?" }],
        },
        actions: [{ type: "star" }],
      },
      { gmail, llm: failing, limit: 25, cache: passthroughCache },
    );

    expect(result.scanned).toBe(1);
    expect(result.skipped).toBe(1);
    expect(result.matches).toHaveLength(0);
  });

  it("caps the number of messages scanned at 100", async () => {
    const messages = Array.from({ length: 150 }, (_, index) =>
      rawMessage(`m${index}`, "Ana <ana@acme.com>"),
    );
    const { gmail, messagesList } = fakeGmail(messages);

    const result = await runDryRun(USER_ID, fromDomainRule("other.com"), {
      gmail,
      llm: fakeLlm(),
      limit: 500,
      cache: passthroughCache,
    });

    expect(result.scanned).toBe(100);
    expect(messagesList).toHaveBeenCalledWith(
      expect.objectContaining({ maxResults: 100 }),
    );
  });
});
