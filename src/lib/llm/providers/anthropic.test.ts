import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  ANTHROPIC_VERSION,
  AnthropicProvider,
  DEFAULT_ANTHROPIC_MODEL,
} from "@/lib/llm/providers/anthropic";
import { LLMProviderError, LLMRateLimitError } from "@/lib/llm/types";

const API_KEY = "sk-ant-test-secret-key-do-not-leak";
const PROMPT = "top secret email body about a private meeting";
const schema = z.object({ answer: z.boolean() });

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function successBody(text: string) {
  return {
    id: "msg_01abc",
    type: "message",
    role: "assistant",
    model: DEFAULT_ANTHROPIC_MODEL,
    content: [{ type: "text", text }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 12, output_tokens: 6 },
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

describe("AnthropicProvider", () => {
  it("sends the Messages API headers and a JSON-only system prompt", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(successBody('```json\n{"answer": true}\n```')),
    );

    const provider = new AnthropicProvider({ apiKey: API_KEY });
    const result = await provider.generateJSON({
      schema,
      messages: [
        { role: "system", content: "You classify email." },
        { role: "user", content: PROMPT },
      ],
      temperature: 0.1,
    });

    expect(result).toEqual({ answer: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.anthropic.com/v1/messages");

    const headers = init.headers as Record<string, string>;
    expect(headers["content-type"]).toBe("application/json");
    expect(headers["x-api-key"]).toBe(API_KEY);
    expect(headers["anthropic-version"]).toBe(ANTHROPIC_VERSION);
    expect(headers.authorization).toBeUndefined();

    const body = JSON.parse(init.body as string);
    expect(body.model).toBe(DEFAULT_ANTHROPIC_MODEL);
    expect(body.max_tokens).toBe(4096);
    // 2026-10-21 API rejects sampling params with a 400 — must never be sent.
    expect(body.temperature).toBeUndefined();
    expect(body.top_p).toBeUndefined();
    expect(body.top_k).toBeUndefined();
    expect(body.system).toContain("You classify email.");
    expect(body.system).toMatch(/JSON/i);
    expect(body.messages).toEqual([{ role: "user", content: PROMPT }]);
  });

  it("uses a configured model and base URL", async () => {
    fetchMock.mockResolvedValue(jsonResponse(successBody('{"answer":false}')));

    const provider = new AnthropicProvider({
      apiKey: API_KEY,
      model: "claude-sonnet-5-5",
      baseURL: "https://proxy.example.com/",
      maxTokens: 512,
    });
    await provider.generateJSON({
      schema,
      messages: [{ role: "user", content: PROMPT }],
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://proxy.example.com/v1/messages");
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe("claude-sonnet-5-5");
    expect(body.max_tokens).toBe(512);
  });

  it("joins multiple text blocks", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        ...successBody(""),
        content: [
          { type: "text", text: '{"answer":' },
          { type: "text", text: " true}" },
        ],
      }),
    );

    const provider = new AnthropicProvider({ apiKey: API_KEY });
    await expect(
      provider.generateJSON({
        schema,
        messages: [{ role: "user", content: PROMPT }],
      }),
    ).resolves.toEqual({ answer: true });
  });

  it("retries once and merges the feedback into the last user turn", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(successBody('{"answer": "nope"}')))
      .mockResolvedValueOnce(jsonResponse(successBody('{"answer": true}')));

    const provider = new AnthropicProvider({ apiKey: API_KEY });
    await expect(
      provider.generateJSON({
        schema,
        messages: [{ role: "user", content: PROMPT }],
      }),
    ).resolves.toEqual({ answer: true });

    const [, retryInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    const retryBody = JSON.parse(retryInit.body as string);
    expect(retryBody.messages).toHaveLength(1);
    expect(retryBody.messages[0].content).toContain(PROMPT);
    expect(retryBody.messages[0].content).toMatch(/failed schema validation/i);
  });

  it("maps 429 to LLMRateLimitError without leaking the key", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(
        { type: "error", error: { type: "rate_limit_error", message: "Number of requests exceeded" } },
        429,
      ),
    );

    const provider = new AnthropicProvider({ apiKey: API_KEY });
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
      jsonResponse(
        { type: "error", error: { type: "api_error", message: "Internal server error" } },
        500,
      ),
    );

    const provider = new AnthropicProvider({ apiKey: API_KEY });
    const error = await provider
      .generateJSON({ schema, messages: [{ role: "user", content: PROMPT }] })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(LLMProviderError);
    expect(String((error as Error).message)).toMatch(/500/);
    expect(String((error as Error).message)).not.toContain(API_KEY);
  });

  it("throws LLMProviderError for a refusal with no text", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        ...successBody(""),
        content: [],
        stop_reason: "refusal",
      }),
    );

    const provider = new AnthropicProvider({ apiKey: API_KEY });
    await expect(
      provider.generateJSON({
        schema,
        messages: [{ role: "user", content: PROMPT }],
      }),
    ).rejects.toBeInstanceOf(LLMProviderError);
  });
});
