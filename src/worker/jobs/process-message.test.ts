import type { calendar_v3, gmail_v1 } from "googleapis";
import { describe, expect, it, vi } from "vitest";

import { runActions as realRunActions } from "@/lib/actions";
import { createFakeStore } from "@/lib/actions/test-support";
import { LLMProviderError } from "@/lib/llm";
import type { LLMProvider } from "@/lib/llm/types";
import { GoogleNotConnectedError } from "@/lib/google/oauth";
import type { AnswerCache } from "@/lib/pipeline/semantic";
import type { UserServices } from "@/lib/pipeline/services";

import {
  processMessage,
  type ProcessMessageAutomation,
  type ProcessMessageDeps,
} from "./process-message";

const USER_ID = "user-1";
const GMAIL_ID = "m1";

function b64(text: string): string {
  return Buffer.from(text, "utf8").toString("base64url");
}

function rawMessage(
  id: string,
  overrides: {
    from?: string;
    subject?: string;
    labels?: string[];
    body?: string;
  } = {},
): gmail_v1.Schema$Message {
  return {
    id,
    threadId: `thread-${id}`,
    internalDate: String(Date.UTC(2026, 11, 1)),
    snippet: `snippet for ${id}`,
    labelIds: overrides.labels ?? ["INBOX", "UNREAD"],
    payload: {
      mimeType: "text/plain",
      headers: [
        { name: "From", value: overrides.from ?? "Ana <ana@acme.com>" },
        { name: "To", value: "me@example.com" },
        { name: "Subject", value: overrides.subject ?? "Hello" },
      ],
      body: { data: b64(overrides.body ?? `body for ${id}`) },
    },
  };
}

function fakeGmail(
  messages: Record<string, gmail_v1.Schema$Message>,
  labels: gmail_v1.Schema$Label[] = [],
) {
  const labelsList = vi.fn(async () => ({ data: { labels } }));
  const messagesGet = vi.fn(
    async (params: gmail_v1.Params$Resource$Users$Messages$Get) => {
      const message = params.id ? messages[params.id] : undefined;
      if (!message) throw new Error(`message ${params.id} not found`);
      return { data: message };
    },
  );

  const gmail = {
    users: {
      labels: { list: labelsList },
      messages: { get: messagesGet },
    },
  } as unknown as gmail_v1.Gmail;

  return { gmail, labelsList, messagesGet };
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

function failingLlm(): LLMProvider {
  return {
    id: "failing",
    async generateJSON<T>(): Promise<T> {
      throw new LLMProviderError("provider unavailable");
    },
  };
}

function servicesFor(gmail: gmail_v1.Gmail, llm: LLMProvider) {
  const store = createFakeStore();
  const getLlm = vi.fn(async () => llm);
  const services = {
    gmail,
    calendar: {} as calendar_v3.Calendar,
    store,
    getLlm,
  } satisfies UserServices;
  return { services, store, getLlm };
}

function automation(
  overrides: Partial<ProcessMessageAutomation> = {},
): ProcessMessageAutomation {
  return {
    id: "automation-1",
    name: "Test automation",
    mode: "auto",
    compiled_rule: {
      trigger: { type: "new_email" },
      conditions: { all: [{ type: "from_domain", value: "acme.com" }] },
      actions: [{ type: "star" }],
    },
    ...overrides,
  };
}

const passthroughCache: AnswerCache = (_userId, _gmailId, _question, compute) =>
  compute();

function runActionsMock() {
  return vi.fn<typeof realRunActions>(async () => []);
}

function deps(
  automations: ProcessMessageAutomation[],
  services: UserServices,
  extra: Partial<ProcessMessageDeps> = {},
): ProcessMessageDeps {
  return {
    loadEnabledAutomations: vi.fn(async () => automations),
    getServices: vi.fn(async () => services),
    answerCache: passthroughCache,
    logger: { warn: vi.fn() },
    ...extra,
  };
}

describe("processMessage", () => {
  it("runs only the matching automation with its own mode and reasons", async () => {
    const { gmail } = fakeGmail({ [GMAIL_ID]: rawMessage(GMAIL_ID) });
    const { services } = servicesFor(gmail, fakeLlm());
    const runActions = runActionsMock();

    const automations = [
      automation({ id: "a1", mode: "auto" }),
      automation({
        id: "a2",
        mode: "suggest",
        name: "Other senders",
        compiled_rule: {
          trigger: { type: "new_email" },
          conditions: { all: [{ type: "from_domain", value: "other.com" }] },
          actions: [{ type: "archive" }],
        },
      }),
    ];

    await processMessage(
      USER_ID,
      GMAIL_ID,
      deps(automations, services, { runActions }),
    );

    expect(runActions).toHaveBeenCalledTimes(1);
    expect(runActions).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: USER_ID,
        automationId: "a1",
        mode: "auto",
        actions: [{ type: "star" }],
        reasons: expect.arrayContaining([
          expect.stringContaining("from domain matches"),
        ]),
      }),
      expect.objectContaining({
        store: services.store,
        gmail: services.gmail,
        calendar: services.calendar,
      }),
    );
  });

  it("batches all semantic questions into one LLM call per email", async () => {
    const { gmail } = fakeGmail({ [GMAIL_ID]: rawMessage(GMAIL_ID) });
    const llm = fakeLlm({ "1": true, "2": false });
    const { services } = servicesFor(gmail, llm);
    const runActions = runActionsMock();

    const automations = [
      automation({
        id: "a1",
        compiled_rule: {
          trigger: { type: "new_email" },
          conditions: {
            all: [
              {
                type: "semantic",
                question: "Is this an interview invitation?",
              },
            ],
          },
          actions: [{ type: "star" }],
        },
      }),
      automation({
        id: "a2",
        compiled_rule: {
          trigger: { type: "new_email" },
          conditions: {
            all: [{ type: "semantic", question: "Does this need a reply?" }],
          },
          actions: [{ type: "archive" }],
        },
      }),
    ];

    await processMessage(
      USER_ID,
      GMAIL_ID,
      deps(automations, services, { runActions }),
    );

    expect(llm.calls).toBe(1);
    expect(runActions).toHaveBeenCalledTimes(1);
    expect(runActions.mock.calls[0][0]).toMatchObject({
      automationId: "a1",
      mode: "auto",
    });
  });

  it("skips an automation whose stored rule is invalid", async () => {
    const { gmail } = fakeGmail({ [GMAIL_ID]: rawMessage(GMAIL_ID) });
    const { services } = servicesFor(gmail, fakeLlm());
    const runActions = runActionsMock();
    const logger = { warn: vi.fn() };

    const automations = [
      automation({ id: "broken", compiled_rule: { nope: true } }),
      automation({ id: "a1" }),
    ];

    await processMessage(
      USER_ID,
      GMAIL_ID,
      deps(automations, services, { runActions, logger }),
    );

    expect(logger.warn).toHaveBeenCalledWith(
      "skipping automation with an invalid compiled rule",
      expect.objectContaining({ automationId: "broken" }),
    );
    expect(runActions).toHaveBeenCalledTimes(1);
    expect(runActions.mock.calls[0][0]).toMatchObject({ automationId: "a1" });
  });

  it("returns without touching Gmail when there are no enabled automations", async () => {
    const { gmail } = fakeGmail({ [GMAIL_ID]: rawMessage(GMAIL_ID) });
    const { services } = servicesFor(gmail, fakeLlm());
    const runActions = runActionsMock();
    const testDeps = deps([], services, { runActions });

    await processMessage(USER_ID, GMAIL_ID, testDeps);

    expect(testDeps.getServices).not.toHaveBeenCalled();
    expect(runActions).not.toHaveBeenCalled();
  });

  it("throws on an LLM failure so pg-boss retries (never treated as no match)", async () => {
    const { gmail } = fakeGmail({ [GMAIL_ID]: rawMessage(GMAIL_ID) });
    const { services } = servicesFor(gmail, failingLlm());
    const runActions = runActionsMock();

    const automations = [
      automation({
        compiled_rule: {
          trigger: { type: "new_email" },
          conditions: {
            all: [{ type: "semantic", question: "Is this an invoice?" }],
          },
          actions: [{ type: "star" }],
        },
      }),
    ];

    await expect(
      processMessage(
        USER_ID,
        GMAIL_ID,
        deps(automations, services, { runActions }),
      ),
    ).rejects.toBeInstanceOf(LLMProviderError);

    expect(runActions).not.toHaveBeenCalled();
  });

  it("completes without throwing when Google is not connected", async () => {
    const { gmail } = fakeGmail({ [GMAIL_ID]: rawMessage(GMAIL_ID) });
    const { services } = servicesFor(gmail, fakeLlm());
    const runActions = runActionsMock();
    const logger = { warn: vi.fn() };
    const testDeps = deps([automation()], services, { runActions, logger });
    testDeps.getServices = vi.fn(async () => {
      throw new GoogleNotConnectedError(USER_ID);
    });

    await expect(
      processMessage(USER_ID, GMAIL_ID, testDeps),
    ).resolves.toBeUndefined();

    expect(logger.warn).toHaveBeenCalledWith(
      "Google account is not connected; skipping message",
      expect.objectContaining({ userId: USER_ID, gmailId: GMAIL_ID }),
    );
    expect(runActions).not.toHaveBeenCalled();
  });

  it("matches has_label by name case-insensitively using Gmail label ids", async () => {
    const { gmail } = fakeGmail(
      {
        [GMAIL_ID]: rawMessage(GMAIL_ID, {
          labels: ["INBOX", "Label_42"],
        }),
      },
      [
        { id: "Label_42", name: "Finance", type: "user" },
        { id: "INBOX", name: "INBOX", type: "system" },
      ],
    );
    const { services } = servicesFor(gmail, fakeLlm());
    const runActions = runActionsMock();

    const automations = [
      automation({
        compiled_rule: {
          trigger: { type: "new_email" },
          conditions: { all: [{ type: "has_label", label: "finance" }] },
          actions: [{ type: "star" }],
        },
      }),
    ];

    await processMessage(
      USER_ID,
      GMAIL_ID,
      deps(automations, services, { runActions }),
    );

    expect(runActions).toHaveBeenCalledTimes(1);
    // The evaluation-only label names must not reach the action layer.
    expect(runActions.mock.calls[0][0]).toMatchObject({
      email: { labelIds: ["INBOX", "Label_42"] },
    });
  });
});
