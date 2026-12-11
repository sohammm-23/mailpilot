import { z, type ZodType } from "zod";

import { LLMProviderError } from "@/lib/llm/types";

/**
 * Shared JSON handling for every provider: models sometimes wrap JSON in
 * markdown fences or add prose around it, so we extract the first JSON value,
 * parse it, validate it with the caller's Zod schema, and retry once with the
 * validation errors when the shape is wrong.
 */

/** Appended to the system prompt so JSON mode actually returns JSON. */
export const JSON_ONLY_INSTRUCTION =
  "Respond with a single valid JSON object and nothing else. Do not wrap it in markdown fences.";

const MAX_FEEDBACK_LENGTH = 1500;

/** Find the first JSON object/array in a model response, ignoring prose. */
export function extractJsonCandidate(text: string): string | undefined {
  const trimmed = text.trim();
  if (!trimmed) return undefined;

  // Prefer an explicit fenced block (```json ... ``` or ``` ... ```).
  const fenced = /```(?:json)?\s*([\s\S]*?)```/gi;
  for (const match of trimmed.matchAll(fenced)) {
    const inner = match[1]?.trim();
    if (inner && (inner.startsWith("{") || inner.startsWith("["))) {
      return inner;
    }
  }

  // Otherwise scan for the first balanced { ... } or [ ... ], respecting
  // braces inside JSON strings (e.g. {"text":"a } b"}).
  const start = findFirstJsonStart(trimmed);
  if (start === -1) return undefined;

  const balanced = scanBalanced(trimmed, start);
  if (balanced) return balanced;

  // Last resort: slice from the first opener to the matching last closer.
  const open = trimmed[start];
  const close = open === "{" ? "}" : "]";
  const end = trimmed.lastIndexOf(close);
  if (end > start) return trimmed.slice(start, end + 1);

  return undefined;
}

function findFirstJsonStart(text: string): number {
  const objectStart = text.indexOf("{");
  const arrayStart = text.indexOf("[");
  if (objectStart === -1) return arrayStart;
  if (arrayStart === -1) return objectStart;
  return Math.min(objectStart, arrayStart);
}

function scanBalanced(text: string, start: number): string | undefined {
  const open = text[start];
  const close = open === "{" ? "}" : "]";
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = start; index < text.length; index += 1) {
    const char = text[index];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
    } else if (char === open) {
      depth += 1;
    } else if (char === close) {
      depth -= 1;
      if (depth === 0) return text.slice(start, index + 1);
    }
  }

  return undefined;
}

export type JsonValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; summary: string };

/** Extract, parse and validate model text against `schema`. */
export function validateJsonText<T>(
  schema: ZodType<T>,
  text: string,
): JsonValidationResult<T> {
  const candidate = extractJsonCandidate(text);
  if (!candidate) {
    return {
      ok: false,
      summary: "The response did not contain a JSON object.",
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    return {
      ok: false,
      summary: "The response was not syntactically valid JSON.",
    };
  }

  const result = schema.safeParse(parsed);
  if (!result.success) {
    return {
      ok: false,
      summary: z.prettifyError(result.error).slice(0, MAX_FEEDBACK_LENGTH),
    };
  }

  return { ok: true, value: result.data };
}

/** The message sent back to the model on a retry. Contains only schema errors. */
export function buildRetryFeedback(summary: string): string {
  return [
    "Your previous response failed schema validation. Return ONLY a JSON object that matches the requested schema, without markdown or commentary.",
    `Validation errors:\n${summary}`,
  ].join("\n\n");
}

/**
 * Validate `text`; on failure ask `retry` for a corrected response once.
 * Throws LLMProviderError if the second attempt is still invalid.
 */
export async function parseJSONWithRetry<T>(
  schema: ZodType<T>,
  text: string,
  retry?: (feedback: string) => Promise<string>,
): Promise<T> {
  const first = validateJsonText(schema, text);
  if (first.ok) return first.value;

  if (!retry) {
    throw new LLMProviderError(
      `Model returned invalid JSON: ${first.summary}`,
    );
  }

  const retriedText = await retry(buildRetryFeedback(first.summary));
  const second = validateJsonText(schema, retriedText);
  if (second.ok) return second.value;

  throw new LLMProviderError(
    `Model returned invalid JSON after one retry: ${second.summary}`,
  );
}
