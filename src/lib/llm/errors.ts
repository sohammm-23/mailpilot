import { LLMProviderError, LLMRateLimitError } from "@/lib/llm/types";

/**
 * Error helpers shared by every provider.
 *
 * Security rule: error messages must never contain API keys or prompt/email
 * content. We only surface a short, redacted provider message and the HTTP
 * status. Prompt content is never included here.
 */

const MAX_DETAIL_LENGTH = 300;

/** Collapse whitespace, redact known secrets and truncate a provider message. */
export function sanitizeErrorMessage(
  message: string,
  secrets: Array<string | undefined> = [],
): string {
  let clean = message.replace(/\s+/g, " ").trim();
  for (const secret of secrets) {
    if (secret) clean = clean.split(secret).join("[redacted]");
  }
  return clean.slice(0, MAX_DETAIL_LENGTH);
}

/** Pull a human-readable message out of an OpenAI/Gemini/Anthropic error body. */
export function extractErrorMessage(body: string): string | undefined {
  if (!body.trim()) return undefined;

  try {
    const parsed: unknown = JSON.parse(body);
    if (!isRecord(parsed)) return undefined;

    const error = parsed.error;
    if (typeof error === "string") return error;
    if (isRecord(error) && typeof error.message === "string") {
      return error.message;
    }
    if (typeof parsed.message === "string") return parsed.message;
    if (typeof parsed.detail === "string") return parsed.detail;
  } catch {
    return undefined;
  }

  return undefined;
}

/**
 * Throw the appropriate typed error for a non-2xx response.
 * 429 → LLMRateLimitError, everything else → LLMProviderError.
 */
export async function assertResponseOk(
  providerId: string,
  response: Response,
  secrets: Array<string | undefined> = [],
): Promise<void> {
  if (response.ok) return;

  let detail: string | undefined;
  try {
    detail = extractErrorMessage(await response.text());
  } catch {
    detail = undefined;
  }

  const message = sanitizeErrorMessage(
    `[${providerId}] HTTP ${response.status}${detail ? `: ${detail}` : ""}`,
    secrets,
  );

  if (response.status === 429) {
    throw new LLMRateLimitError(message);
  }
  throw new LLMProviderError(message);
}

/**
 * `fetch` wrapper that converts network failures into LLMProviderError.
 * The URL is deliberately omitted from the message: base URLs are not secret,
 * but this keeps messages free of anything user-supplied.
 */
export async function safeFetch(
  providerId: string,
  url: string,
  init: RequestInit,
  secrets: Array<string | undefined> = [],
): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "unknown error";
    throw new LLMProviderError(
      sanitizeErrorMessage(`[${providerId}] network error: ${detail}`, secrets),
    );
  }
}

/** Parse a JSON response body without ever echoing its contents in errors. */
export async function readJsonResponse(
  providerId: string,
  response: Response,
): Promise<unknown> {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new LLMProviderError(
      `[${providerId}] returned a response that was not valid JSON`,
    );
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
