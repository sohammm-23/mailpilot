/**
 * Error sanitisation for anything written to `action_log.error`.
 *
 * Security rules (docs/PLAN.md): never log tokens, keys or email bodies. The
 * values that reach us from googleapis can embed OAuth tokens, API keys or
 * bearer headers in their messages, so they are redacted before truncation.
 */

export const MAX_ERROR_LENGTH = 300;

const REDACTIONS: Array<[RegExp, string]> = [
  // Google OAuth access tokens.
  [/\bya29\.[A-Za-z0-9._-]+/g, "[redacted-token]"],
  // Google OAuth refresh tokens.
  [/\b1\/\/[A-Za-z0-9._-]+/g, "[redacted-token]"],
  // Google API keys.
  [/\bAIza[0-9A-Za-z_-]{20,}\b/g, "[redacted-key]"],
  // OpenAI-style keys.
  [/\bsk-[A-Za-z0-9_-]{16,}\b/g, "[redacted-key]"],
  // `access_token=…`, `client_secret: …`, `api_key=…`, …
  [
    /\b(access_token|refresh_token|id_token|client_secret|api[_-]?key)\b\s*[=:]\s*[^\s,;"'&]+/gi,
    "$1=[redacted]",
  ],
  // Authorization headers.
  [/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]"],
];

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message.trim() || error.name;
  }
  if (typeof error === "string") {
    return error;
  }
  try {
    return JSON.stringify(error) ?? String(error);
  } catch {
    return String(error);
  }
}

/**
 * Convert any thrown value into a short, token-free string safe to persist and
 * show to the user. Messages are truncated to 300 characters.
 */
export function sanitizeError(error: unknown): string {
  let message = errorMessage(error).replace(/[\u0000-\u001f\u007f]+/g, " ");

  for (const [pattern, replacement] of REDACTIONS) {
    message = message.replace(pattern, replacement);
  }

  message = message.replace(/\s+/g, " ").trim();
  if (!message) return "Unknown error";
  if (message.length <= MAX_ERROR_LENGTH) return message;
  return `${message.slice(0, MAX_ERROR_LENGTH - 1)}…`;
}
