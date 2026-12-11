import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  DEFAULT_GEMINI_MODEL,
  GeminiProvider,
} from "@/lib/llm/providers/gemini";
import { LLMProviderError, LLMRateLimitError } from "@/lib/llm/types";

const API_KEY = "AIza-test-secret-key-do-not-leak";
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
    candidates: [
      {
        content: { parts: [{ text }], role: "model" },
        finishReason: "STOP",
        index: 0,
      },
    ],
    usageMetadata: {
      promptTokenCount: 12,
      candidatesTokenCount: 6,
      totalTokenCount: 18,
    },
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

describe("GeminiProvider", () => {
  it("posts to generateContent with the key header and JSON config", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(successBody('```json\n{"answer": true}\n```')),
    );

    const provider = new GeminiProvider({ apiKey: API_KEY });
    const result = await provider.generateJSON({
      schema,
      messages: [
        { role: "system", content: "You classify email." },
        { role: "user", content: PROMPT },
      ],
      temperature: 0.2,
    });

    expect(result).toEqual({ answer: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      `https://generativelanguage.googleapis.com/v1beta/models/${DEFAULT_GEMINI_MODEL}:generateContent`,
    );
    expect(url).toContain("gemini-3.5-flash-lite");

    const headers = init.headers as Record<string, string>;
    expect(headers["content-type"]).toBe("application/json");
    expect(headers["x-goog-api-key"]).toBe(API_KEY);
    expect(headers.authorization).toBeUndefined();

    const body = JSON.parse(init.body as string);
    expect(body.contents).toEqual([
      { role: "user", parts: [{ text: PROMPT }] },
    ]);
    expect(body.systemInstruction.parts[0].text).toContain(
      "You classify email.",
    );
    expect(body.systemInstruction.parts[0].text).toMatch(/JSON/i);
    expect(body.generationConfig).toEqual({
      responseMimeType: "application/json",
    });
    // Gemini 3.x deprecates sampling parameters.
    expect(body.generationConfig.temperature).toBeUndefined();
    expect(body.temperature).toBeUndefined();
  });

  it("uses a configured model and base URL", async () => {
    fetchMock.mockResolvedValue(jsonResponse(successBody('{"answer":false}')));

    const provider = new GeminiProvider({
      apiKey: API_KEY,
      model: "gemini-3.8-flash",
      baseURL: "https://proxy.example.com/",
    });
    await provider.generateJSON({
      schema,
      messages: [{ role: "user", content: PROMPT }],
    });

    const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      "https://proxy.example.com/v1beta/models/gemini-3.8-flash:generateContent",
    );
  });

  it("maps assistant turns to the model role and merges consecutive turns", async () => {
    fetchMock.mockResolvedValue(jsonResponse(successBody('{"answer":true}')));

    const provider = new GeminiProvider({ apiKey: API_KEY });
    await provider.generateJSON({
      schema,
      messages: [
        { role: "user", content: "first" },
        { role: "assistant", content: "second" },
        { role: "user", content: "third" },
        { role: "user", content: "fourth" },
      ],
    });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.contents).toEqual([
      { role: "user", parts: [{ text: "first" }] },
      { role: "model", parts: [{ text: "second" }] },
      {
        role: "user",
        parts: [{ text: "third" }, { text: "fourth" }],
      },
    ]);
  });

  it("retries once when the JSON fails schema validation", async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(successBody('{"answer": "definitely"}')),
      )
      .mockResolvedValueOnce(jsonResponse(successBody('{"answer": true}')));

    const provider = new GeminiProvider({ apiKey: API_KEY });
    const result = await provider.generateJSON({
      schema,
      messages: [{ role: "user", content: PROMPT }],
    });

    expect(result).toEqual({ answer: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const [, retryInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    const retryBody = JSON.parse(retryInit.body as string);
    // Consecutive user turns are merged into one content entry.
    expect(retryBody.contents).toHaveLength(1);
    expect(retryBody.contents[0].parts).toHaveLength(2);
    expect(retryBody.contents[0].parts[1].text).toMatch(
      /failed schema validation/i,
    );
  });

  it("maps 429 to LLMRateLimitError without leaking the key", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(
        { error: { code: 429, message: "Resource has been exhausted" } },
        429,
      ),
    );

    const provider = new GeminiProvider({ apiKey: API_KEY });
    const error = await provider
      .generateJSON({ schema, messages: [{ role: "user", content: PROMPT }] })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(LLMRateLimitError);
    expect(String((error as Error).message)).toMatch(/429/);
    expect(String((error as Error).message)).not.toContain(API_KEY);
    expect(String((error as Error).message)).not.toContain(PROMPT);
  });

  it("maps 503 to LLMProviderError", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(
        { error: { code: 503, message: "The model is overloaded" } },
        503,
      ),
    );

    const provider = new GeminiProvider({ apiKey: API_KEY });
    await expect(
      provider.generateJSON({
        schema,
        messages: [{ role: "user", content: PROMPT }],
      }),
    ).rejects.toBeInstanceOf(LLMProviderError);
  });

  it("throws LLMProviderError when candidates are blocked", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        promptFeedback: { blockReason: "SAFETY" },
        candidates: [{ finishReason: "SAFETY" }],
      }),
    );

    const provider = new GeminiProvider({ apiKey: API_KEY });
    await expect(
      provider.generateJSON({
        schema,
        messages: [{ role: "user", content: PROMPT }],
      }),
    ).rejects.toBeInstanceOf(LLMProviderError);
  });
});
