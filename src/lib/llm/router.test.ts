import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { getEnv } from "@/lib/env";
import {
  createRouter,
  getDefaultProvider,
  getProviderForUser,
  parseRetryAfterMs,
} from "@/lib/llm/router";
import { GeminiProvider } from "@/lib/llm/providers/gemini";
import {
  LLMProviderError,
  LLMRateLimitError,
  type LLMProvider,
} from "@/lib/llm/types";

const mocks = vi.hoisted(() => ({
  getEnv: vi.fn(),
  decrypt: vi.fn(),
  limit: vi.fn(),
  where: vi.fn(),
  from: vi.fn(),
  select: vi.fn(),
}));

vi.mock("@/lib/env", () => ({ getEnv: mocks.getEnv }));
vi.mock("@/lib/crypto", () => ({ decrypt: mocks.decrypt }));
vi.mock("@/lib/db", () => ({ db: { select: mocks.select } }));

const schema = z.object({ answer: z.boolean() });
const messages = [{ role: "user" as const, content: "Is this an invite?" }];

type EnvShape = ReturnType<typeof getEnv>;

function makeEnv(
  overrides: { GEMINI_API_KEY?: string; GROQ_API_KEY?: string } = {},
): EnvShape {
  return {
    NODE_ENV: "test",
    DATABASE_URL: "postgres://localhost/mailpilot_test",
    BETTER_AUTH_SECRET: "x".repeat(32),
    BETTER_AUTH_URL: "http://localhost:3000",
    ENCRYPTION_KEY: Buffer.alloc(32),
    GOOGLE_CLIENT_ID: undefined,
    GOOGLE_CLIENT_SECRET: undefined,
    GEMINI_API_KEY: undefined,
    GROQ_API_KEY: undefined,
    TELEGRAM_BOT_TOKEN: undefined,
    GMAIL_PUBSUB_TOPIC: undefined,
    ...overrides,
  };
}

function fakeProvider(id: string, impl: () => Promise<unknown>): LLMProvider {
  return {
    id,
    generateJSON: async () => (await impl()) as never,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const fetchMock = vi.fn();

beforeEach(() => {
  mocks.getEnv.mockReset();
  mocks.decrypt.mockReset();
  mocks.limit.mockReset();
  mocks.where.mockReset().mockReturnValue({ limit: mocks.limit });
  mocks.from.mockReset().mockReturnValue({ where: mocks.where });
  mocks.select.mockReset().mockReturnValue({ from: mocks.from });
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createRouter", () => {
  it("returns the first successful provider", async () => {
    const second = vi.fn(async () => ({ answer: true }));
    const router = createRouter([
      fakeProvider("first", async () => ({ answer: false })),
      fakeProvider("second", second),
    ]);

    await expect(router.generateJSON({ schema, messages })).resolves.toEqual({
      answer: false,
    });
    expect(second).not.toHaveBeenCalled();
  });

  it("falls through on rate limits", async () => {
    const router = createRouter([
      fakeProvider("first", async () => {
        throw new LLMRateLimitError("429");
      }),
      fakeProvider("second", async () => ({ answer: true })),
    ]);

    await expect(router.generateJSON({ schema, messages })).resolves.toEqual({
      answer: true,
    });
    expect(router.id).toBe("router(first > second)");
  });

  it("falls through on provider errors", async () => {
    const router = createRouter([
      fakeProvider("first", async () => {
        throw new LLMProviderError("500");
      }),
      fakeProvider("second", async () => ({ answer: true })),
    ]);

    await expect(router.generateJSON({ schema, messages })).resolves.toEqual({
      answer: true,
    });
  });

  it("throws the last error when every provider fails", async () => {
    const router = createRouter([
      fakeProvider("first", async () => {
        throw new LLMRateLimitError("first failure");
      }),
      fakeProvider("second", async () => {
        throw new LLMProviderError("last failure");
      }),
    ]);

    const error = await router
      .generateJSON({ schema, messages })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(LLMProviderError);
    expect(String((error as Error).message)).toBe("last failure");
  });

  it("does not fall through on unexpected errors", async () => {
    const second = vi.fn(async () => ({ answer: true }));
    const router = createRouter([
      fakeProvider("first", async () => {
        throw new Error("bug");
      }),
      fakeProvider("second", second),
    ]);

    await expect(router.generateJSON({ schema, messages })).rejects.toThrow(
      "bug",
    );
    expect(second).not.toHaveBeenCalled();
  });

  it("requires at least one provider", () => {
    expect(() => createRouter([])).toThrow(/at least one provider/i);
  });
});

describe("getDefaultProvider", () => {
  it("routes Gemini to Groq when both keys are set", () => {
    mocks.getEnv.mockReturnValue(
      makeEnv({ GEMINI_API_KEY: "gemini-key", GROQ_API_KEY: "groq-key" }),
    );

    const provider = getDefaultProvider();
    expect(provider.id).toBe(
      "router(gemini > groq > groq:qwen/qwen3.8-27b)",
    );
  });

  it("uses Gemini alone when only GEMINI_API_KEY is set", () => {
    mocks.getEnv.mockReturnValue(makeEnv({ GEMINI_API_KEY: "gemini-key" }));

    const provider = getDefaultProvider();
    expect(provider).toBeInstanceOf(GeminiProvider);
    expect(provider.id).toBe("gemini");
  });

  it("uses Groq alone when only GROQ_API_KEY is set", () => {
    mocks.getEnv.mockReturnValue(makeEnv({ GROQ_API_KEY: "groq-key" }));

    const provider = getDefaultProvider();
    // Two Groq models: limits are per model, so the second adds capacity.
    expect(provider.id).toBe("router(groq > groq:qwen/qwen3.8-27b)");
  });

  it("throws a clear error when no keys are set", () => {
    mocks.getEnv.mockReturnValue(makeEnv());

    expect(() => getDefaultProvider()).toThrow(
      /GEMINI_API_KEY or GROQ_API_KEY/,
    );
  });
});

describe("getProviderForUser", () => {
  it("uses the default pool when there is no settings row", async () => {
    mocks.limit.mockResolvedValue([]);
    mocks.getEnv.mockReturnValue(makeEnv({ GEMINI_API_KEY: "gemini-key" }));

    const provider = await getProviderForUser("user_1");
    expect(provider).toBeInstanceOf(GeminiProvider);
  });

  it("uses the default pool when the row says 'default'", async () => {
    mocks.limit.mockResolvedValue([
      {
        user_id: "user_1",
        provider: "default",
        model: null,
        api_key_enc: null,
        base_url: null,
      },
    ]);
    mocks.getEnv.mockReturnValue(makeEnv({ GROQ_API_KEY: "groq-key" }));

    const provider = await getProviderForUser("user_1");
    expect(provider.id).toBe("router(groq > groq:qwen/qwen3.8-27b)");
  });

  it("builds the user's OpenAI provider with the decrypted key", async () => {
    mocks.limit.mockResolvedValue([
      {
        user_id: "user_1",
        provider: "openai",
        model: "gpt-4o-mini",
        api_key_enc: "encrypted-key",
        base_url: null,
      },
    ]);
    mocks.decrypt.mockReturnValue("sk-user-owned-key");
    mocks.getEnv.mockReturnValue(makeEnv({ GEMINI_API_KEY: "gemini-key" }));
    fetchMock.mockResolvedValue(
      jsonResponse({
        choices: [
          { index: 0, message: { role: "assistant", content: '{"answer":true}' } },
        ],
      }),
    );

    const provider = await getProviderForUser("user_1");
    expect(provider.id).toBe("router(openai > gemini)");

    await provider.generateJSON({ schema, messages });

    expect(mocks.decrypt).toHaveBeenCalledWith("encrypted-key");
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.openai.com/v1/chat/completions");
    expect((init.headers as Record<string, string>).authorization).toBe(
      "Bearer sk-user-owned-key",
    );
  });

  it("falls back to the default pool when the user's provider is rate limited", async () => {
    mocks.limit.mockResolvedValue([
      {
        user_id: "user_1",
        provider: "openai",
        model: "gpt-4o-mini",
        api_key_enc: "encrypted-key",
        base_url: null,
      },
    ]);
    mocks.decrypt.mockReturnValue("sk-user-owned-key");
    mocks.getEnv.mockReturnValue(makeEnv({ GEMINI_API_KEY: "gemini-key" }));

    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({ error: { message: "Rate limit reached" } }, 429),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          candidates: [
            {
              content: { parts: [{ text: '{"answer":true}' }], role: "model" },
              finishReason: "STOP",
            },
          ],
        }),
      );

    const provider = await getProviderForUser("user_1");
    await expect(provider.generateJSON({ schema, messages })).resolves.toEqual({
      answer: true,
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect((fetchMock.mock.calls[0] as [string])[0]).toBe(
      "https://api.openai.com/v1/chat/completions",
    );
    expect((fetchMock.mock.calls[1] as [string])[0]).toContain(
      "generativelanguage.googleapis.com",
    );
  });

  it("falls back to the default pool when the user's key is missing", async () => {
    mocks.limit.mockResolvedValue([
      {
        user_id: "user_1",
        provider: "openai",
        model: null,
        api_key_enc: null,
        base_url: null,
      },
    ]);
    mocks.getEnv.mockReturnValue(makeEnv({ GEMINI_API_KEY: "gemini-key" }));

    const provider = await getProviderForUser("user_1");
    expect(provider).toBeInstanceOf(GeminiProvider);
    expect(mocks.decrypt).not.toHaveBeenCalled();
  });

  it("builds an Ollama provider without a key or JSON mode", async () => {
    mocks.limit.mockResolvedValue([
      {
        user_id: "user_1",
        provider: "ollama",
        model: "llama3.1",
        api_key_enc: null,
        base_url: "http://localhost:11434/v1",
      },
    ]);
    mocks.getEnv.mockReturnValue(makeEnv());
    fetchMock.mockResolvedValue(
      jsonResponse({
        choices: [
          { index: 0, message: { role: "assistant", content: '{"answer":false}' } },
        ],
      }),
    );

    const provider = await getProviderForUser("user_1");
    await expect(provider.generateJSON({ schema, messages })).resolves.toEqual({
      answer: false,
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://localhost:11434/v1/chat/completions");
    expect((init.headers as Record<string, string>).authorization).toBeUndefined();
    expect(JSON.parse(init.body as string).response_format).toBeUndefined();
  });

  it("keeps the user's provider even if server env is invalid", async () => {
    mocks.limit.mockResolvedValue([
      {
        user_id: "user_1",
        provider: "anthropic",
        model: "claude-haiku-5-5",
        api_key_enc: "encrypted-key",
        base_url: null,
      },
    ]);
    mocks.decrypt.mockReturnValue("sk-ant-user-key");
    mocks.getEnv.mockImplementation(() => {
      throw new Error("Invalid environment variables");
    });

    const provider = await getProviderForUser("user_1");
    expect(provider.id).toBe("anthropic");
  });
});


describe("parseRetryAfterMs", () => {
  it("parses seconds and milliseconds hints", () => {
    expect(parseRetryAfterMs("Please try again in 3.75s. Need more")).toBe(3750);
    expect(parseRetryAfterMs("retry in 250ms")).toBe(250);
    expect(parseRetryAfterMs("quota exceeded")).toBeNull();
  });
});

describe("createRouter inline retry", () => {
  it("waits once and retries when every provider is briefly rate limited", async () => {
    vi.useFakeTimers();
    try {
      let calls = 0;
      const flaky: LLMProvider = {
        id: "flaky",
        async generateJSON<T>(): Promise<T> {
          calls++;
          if (calls === 1) {
            throw new LLMRateLimitError("[groq] HTTP 429: try again in 1.5s");
          }
          return { ok: true } as T;
        },
      };
      const promise = createRouter([flaky]).generateJSON({
        schema: z.object({ ok: z.boolean() }),
        messages: [{ role: "user", content: "hi" }],
      });
      await vi.advanceTimersByTimeAsync(2_000);
      await expect(promise).resolves.toEqual({ ok: true });
      expect(calls).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not wait for long retry hints", async () => {
    let calls = 0;
    const slow: LLMProvider = {
      id: "slow",
      async generateJSON<T>(): Promise<T> {
        calls++;
        throw new LLMRateLimitError("[groq] HTTP 429: try again in 45s");
      },
    };
    await expect(
      createRouter([slow]).generateJSON({
        schema: z.object({ ok: z.boolean() }),
        messages: [{ role: "user", content: "hi" }],
      }),
    ).rejects.toBeInstanceOf(LLMRateLimitError);
    expect(calls).toBe(1);
  });
});
