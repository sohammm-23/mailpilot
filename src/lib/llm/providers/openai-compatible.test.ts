import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { OpenAICompatibleProvider } from "@/lib/llm/providers/openai-compatible";
import { LLMProviderError, LLMRateLimitError } from "@/lib/llm/types";

const API_KEY = "sk-test-secret-key-do-not-leak";
const PROMPT = "top secret email body about a private meeting";
const schema = z.object({ answer: z.boolean() });

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function successBody(content: string) {
  return {
    id: "chatcmpl-123",
    object: "chat.completion",
    created: 1710000000,
    model: "llama-3.1-8b-instant",
    choices: [
      {
        index: 0,
        message: { role: "assistant", content },
        finish_reason: "stop",
      },
    ],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  };
}

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function createProvider(overrides: Partial<{ apiKey: string }> = {}) {
  return new OpenAICompatibleProvider({
    id: "groq",
    baseURL: "https://api.groq.com/openai/v1/",
    apiKey: overrides.apiKey ?? API_KEY,
    model: "llama-3.1-8b-instant",
    extraHeaders: { "x-title": "mailpilot" },
  });
}

describe("OpenAICompatibleProvider", () => {
  it("sends the right URL, headers and body", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(successBody('```json\n{"answer": true}\n```')),
    );

    const provider = createProvider();
    const result = await provider.generateJSON({
      schema,
      messages: [
        { role: "system", content: "You classify email." },
        { role: "user", content: PROMPT },
      ],
      temperature: 0,
    });

    expect(result).toEqual({ answer: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.groq.com/openai/v1/chat/completions");

    const headers = init.headers as Record<string, string>;
    expect(headers["content-type"]).toBe("application/json");
    expect(headers.authorization).toBe(`Bearer ${API_KEY}`);
    expect(headers["x-title"]).toBe("mailpilot");

    expect(init.method).toBe("POST");
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe("llama-3.1-8b-instant");
    expect(body.temperature).toBe(0);
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(body.messages).toEqual([
      { role: "system", content: "You classify email." },
      { role: "user", content: PROMPT },
    ]);
  });

  it("adds a JSON system instruction when none is present", async () => {
    fetchMock.mockResolvedValue(jsonResponse(successBody('{"answer":false}')));

    await createProvider().generateJSON({
      schema,
      messages: [{ role: "user", content: PROMPT }],
    });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.messages[0].role).toBe("system");
    expect(body.messages[0].content).toMatch(/JSON/i);
    expect(body.temperature).toBeUndefined();
  });

  it("omits the Authorization header when no key is configured", async () => {
    fetchMock.mockResolvedValue(jsonResponse(successBody('{"answer":true}')));

    const provider = new OpenAICompatibleProvider({
      id: "ollama",
      baseURL: "http://localhost:11434/v1",
      model: "llama3.1",
    });
    await provider.generateJSON({ schema, messages: [{ role: "user", content: PROMPT }] });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(headers.authorization).toBeUndefined();
  });

  it("can disable JSON mode for gateways that reject response_format", async () => {
    fetchMock.mockResolvedValue(jsonResponse(successBody('{"answer":true}')));

    const provider = new OpenAICompatibleProvider({
      id: "ollama",
      baseURL: "http://localhost:11434/v1",
      model: "llama3.1",
      jsonMode: false,
    });
    await provider.generateJSON({ schema, messages: [{ role: "user", content: PROMPT }] });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.response_format).toBeUndefined();
  });

  it("maps 429 to LLMRateLimitError without leaking the key", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ error: { message: "Rate limit reached for requests" } }, 429),
    );

    const provider = createProvider();
    const error = await provider
      .generateJSON({ schema, messages: [{ role: "user", content: PROMPT }] })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(LLMRateLimitError);
    expect(String((error as Error).message)).toMatch(/429/);
    expect(String((error as Error).message)).not.toContain(API_KEY);
    expect(String((error as Error).message)).not.toContain(PROMPT);
  });

  it("maps 500 to LLMProviderError without leaking the key", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ error: { message: "Internal server error" } }, 500),
    );

    const provider = createProvider();
    const error = await provider
      .generateJSON({ schema, messages: [{ role: "user", content: PROMPT }] })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(LLMProviderError);
    expect(String((error as Error).message)).toMatch(/500/);
    expect(String((error as Error).message)).not.toContain(API_KEY);
  });

  it("wraps network errors in LLMProviderError", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));

    const provider = createProvider();
    const error = await provider
      .generateJSON({ schema, messages: [{ role: "user", content: PROMPT }] })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(LLMProviderError);
    expect(String((error as Error).message)).toMatch(/network error/i);
    expect(String((error as Error).message)).not.toContain(API_KEY);
  });

  it("rejects responses without choices", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ choices: [] }));

    await expect(
      createProvider().generateJSON({
        schema,
        messages: [{ role: "user", content: PROMPT }],
      }),
    ).rejects.toBeInstanceOf(LLMProviderError);
  });
});
