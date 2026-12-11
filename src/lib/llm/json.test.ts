import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  buildRetryFeedback,
  extractJsonCandidate,
  parseJSONWithRetry,
  validateJsonText,
} from "@/lib/llm/json";
import { LLMProviderError } from "@/lib/llm/types";

const answerSchema = z.object({ answer: z.boolean() });

describe("extractJsonCandidate", () => {
  it("unwraps a ```json fenced block", () => {
    const text = 'Here you go:\n```json\n{"answer": true}\n```\nDone.';
    expect(extractJsonCandidate(text)).toBe('{"answer": true}');
  });

  it("unwraps an unlabelled ``` fence", () => {
    const text = "```\n{\"answer\": false}\n```";
    expect(extractJsonCandidate(text)).toBe('{"answer": false}');
  });

  it("finds JSON surrounded by prose", () => {
    const text = 'Sure! The result is {"answer": false} as requested.';
    expect(extractJsonCandidate(text)).toBe('{"answer": false}');
  });

  it("handles braces inside JSON strings", () => {
    const text = 'prefix {"text": "a } b { c", "answer": true} suffix';
    expect(extractJsonCandidate(text)).toBe(
      '{"text": "a } b { c", "answer": true}',
    );
  });

  it("handles arrays", () => {
    const text = '["first", "second"]';
    expect(extractJsonCandidate(text)).toBe('["first", "second"]');
  });

  it("returns undefined when there is no JSON", () => {
    expect(extractJsonCandidate("I cannot answer that.")).toBeUndefined();
    expect(extractJsonCandidate("")).toBeUndefined();
  });
});

describe("validateJsonText", () => {
  it("parses and validates fenced output", () => {
    const result = validateJsonText(answerSchema, '```json\n{"answer":true}\n```');
    expect(result).toEqual({ ok: true, value: { answer: true } });
  });

  it("reports schema failures with a zod summary", () => {
    const result = validateJsonText(answerSchema, '{"answer":"yes"}');

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.summary.toLowerCase()).toContain("answer");
    }
  });

  it("reports malformed JSON", () => {
    const result = validateJsonText(answerSchema, '{"answer": }');

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.summary).toMatch(/not syntactically valid JSON/i);
    }
  });
});

describe("parseJSONWithRetry", () => {
  it("returns valid JSON without retrying", async () => {
    const retry = vi.fn(async () => '{"answer": false}');

    await expect(
      parseJSONWithRetry(answerSchema, '{"answer": true}', retry),
    ).resolves.toEqual({ answer: true });
    expect(retry).not.toHaveBeenCalled();
  });

  it("retries once with the validation error after invalid JSON", async () => {
    const retry = vi.fn(async (feedback: string) =>
      feedback ? '{"answer": true}' : '{"answer": false}',
    );

    await expect(
      parseJSONWithRetry(answerSchema, '{"answer": "yes"}', retry),
    ).resolves.toEqual({ answer: true });

    expect(retry).toHaveBeenCalledTimes(1);
    expect(retry.mock.calls[0][0]).toMatch(/failed schema validation/i);
    expect(retry.mock.calls[0][0]).toMatch(/answer/);
  });

  it("retries after syntactically invalid JSON", async () => {
    const retry = vi.fn(async () => '{"answer": false}');

    await expect(
      parseJSONWithRetry(answerSchema, "not json at all", retry),
    ).resolves.toEqual({ answer: false });
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("throws LLMProviderError when the retry is also invalid", async () => {
    const retry = vi.fn(async () => '{"answer": "still wrong"}');

    await expect(
      parseJSONWithRetry(answerSchema, '{"answer": "wrong"}', retry),
    ).rejects.toBeInstanceOf(LLMProviderError);
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("throws when no retry function is provided", async () => {
    await expect(
      parseJSONWithRetry(answerSchema, "no json here"),
    ).rejects.toBeInstanceOf(LLMProviderError);
  });
});

describe("buildRetryFeedback", () => {
  it("contains the schema errors and asks for JSON only", () => {
    const feedback = buildRetryFeedback("answer: expected boolean");
    expect(feedback).toMatch(/only a json object/i);
    expect(feedback).toContain("answer: expected boolean");
  });
});
