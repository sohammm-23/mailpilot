import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CompiledRule } from "@/lib/engine";
import type { EmailFacts } from "@/lib/email/types";
import { LLMProviderError } from "@/lib/llm";
import type { LLMProvider } from "@/lib/llm/types";

import { dryRunForUser } from "./services";

const state = vi.hoisted(() => ({
  llm: null as unknown as LLMProvider,
  messageIds: [] as string[],
  messages: {} as Record<string, EmailFacts>,
  runActions: vi.fn(),
}));

vi.mock("@/lib/google/oauth", () => ({
  getGoogleClientForUser: vi.fn(async () => ({})),
}));

vi.mock("@/lib/db", () => ({
  getDb: () => ({}),
}));

vi.mock("@/lib/llm/router", () => ({
  getProviderForUser: vi.fn(async () => state.llm),
}));

vi.mock("@/lib/llm/cache", () => ({
  withCache: async (
    _userId: string,
    _gmailId: string,
    _question: string,
    compute: () => Promise<boolean>,
  ) => compute(),
}));

vi.mock("@/lib/google/gmail", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/google/gmail")>();
  return {
    ...actual,
    listRecentMessageIds: vi.fn(async (_gmail: unknown, limit: number) =>
      state.messageIds.slice(0, limit),
    ),
    getMessage: vi.fn(async (_gmail: unknown, id: string) => state.messages[id]),
  };
});

vi.mock("@/lib/pipeline/labels", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./labels")>();
  return {
    ...actual,
    fetchLabelIndex: vi.fn(async () => ({
      nameById: new Map<string, string>(),
      idByName: new Map<string, string>(),
    })),
  };
});

vi.mock("@/lib/actions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/actions")>();
  return { ...actual, runActions: state.runActions };
});

function email(id: string, from: string): EmailFacts {
  return {
    gmailId: id,
    threadId: `thread-${id}`,
    from,
    fromAddress: from,
    to: "me@example.com",
    subject: `Subject ${id}`,
    snippet: "snippet",
    bodyText: "body",
    labelIds: ["INBOX", "UNREAD"],
    hasAttachment: false,
    receivedAt: new Date("2026-12-01T12:00:00Z"),
  };
}

function rule(): CompiledRule {
  return {
    trigger: { type: "new_email" },
    conditions: { all: [{ type: "from_domain", value: "acme.com" }] },
    actions: [{ type: "star" }],
  };
}

function fakeLlm(response: Record<string, boolean> = { "1": true }): LLMProvider {
  return {
    id: "fake",
    async generateJSON<T>(opts: {
      schema: import("zod").ZodType<T>;
    }): Promise<T> {
      return opts.schema.parse(response);
    },
  };
}

beforeEach(() => {
  state.llm = fakeLlm();
  state.messageIds = ["m1", "m2"];
  state.messages = {
    m1: email("m1", "ana@acme.com"),
    m2: email("m2", "sam@other.com"),
  };
  state.runActions.mockReset();
});

describe("dryRunForUser", () => {
  it("scans recent mail, reports matches, and never runs an action", async () => {
    const result = await dryRunForUser("user-1", rule(), { limit: 25 });

    expect(result.scanned).toBe(2);
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0]).toMatchObject({
      gmailId: "m1",
      actions: ["star the email"],
    });
    expect(state.runActions).not.toHaveBeenCalled();
  });

  it("counts an LLM failure as skipped instead of failing the dry run", async () => {
    state.llm = {
      id: "failing",
      async generateJSON<T>(): Promise<T> {
        throw new LLMProviderError("provider down");
      },
    };

    const result = await dryRunForUser(
      "user-1",
      {
        trigger: { type: "new_email" },
        conditions: {
          all: [{ type: "semantic", question: "Is this an invoice?" }],
        },
        actions: [{ type: "star" }],
      },
      { limit: 25 },
    );

    expect(result.scanned).toBe(2);
    expect(result.skipped).toBe(2);
    expect(result.matches).toHaveLength(0);
    expect(state.runActions).not.toHaveBeenCalled();
  });
});
