import { describe, expect, it } from "vitest";

import {
  assertResponseOk,
  extractErrorMessage,
  sanitizeErrorMessage,
} from "@/lib/llm/errors";
import { LLMProviderError, LLMRateLimitError } from "@/lib/llm/types";

function response(status: number, body: string): Response {
  return new Response(body, { status });
}

describe("sanitizeErrorMessage", () => {
  it("redacts secrets and collapses whitespace", () => {
    const message = sanitizeErrorMessage(
      "  Bad key\n sk-secret-123   was rejected  ",
      ["sk-secret-123"],
    );
    expect(message).toBe("Bad key [redacted] was rejected");
  });

  it("truncates long messages", () => {
    const message = sanitizeErrorMessage("x".repeat(1000));
    expect(message.length).toBeLessThanOrEqual(300);
  });
});

describe("extractErrorMessage", () => {
  it("reads OpenAI/Gemini/Anthropic error shapes", () => {
    expect(
      extractErrorMessage(JSON.stringify({ error: { message: "nope" } })),
    ).toBe("nope");
    expect(extractErrorMessage(JSON.stringify({ error: "nope" }))).toBe("nope");
    expect(extractErrorMessage(JSON.stringify({ message: "nope" }))).toBe(
      "nope",
    );
  });

  it("ignores empty or non-JSON bodies", () => {
    expect(extractErrorMessage("")).toBeUndefined();
    expect(extractErrorMessage("<html>gateway error</html>")).toBeUndefined();
  });
});

describe("assertResponseOk", () => {
  it("resolves for 2xx responses", async () => {
    await expect(
      assertResponseOk("test", response(200, "{}")),
    ).resolves.toBeUndefined();
  });

  it("maps 429 to LLMRateLimitError", async () => {
    await expect(
      assertResponseOk("test", response(429, '{"error":{"message":"slow down"}}')),
    ).rejects.toBeInstanceOf(LLMRateLimitError);
  });

  it("maps other failures to LLMProviderError", async () => {
    await expect(
      assertResponseOk("test", response(500, '{"error":{"message":"boom"}}')),
    ).rejects.toBeInstanceOf(LLMProviderError);
  });

  it("never includes a configured secret in the message", async () => {
    const error = await assertResponseOk(
      "test",
      response(401, '{"error":{"message":"Incorrect API key provided: sk-secret-123"}}'),
      ["sk-secret-123"],
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(LLMProviderError);
    expect(String((error as Error).message)).not.toContain("sk-secret-123");
    expect(String((error as Error).message)).toContain("[redacted]");
  });
});
