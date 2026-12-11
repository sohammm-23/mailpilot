import { describe, expect, it } from "vitest";

import { MAX_ERROR_LENGTH, sanitizeError } from "./sanitize";

describe("sanitizeError", () => {
  it("redacts Google OAuth access tokens", () => {
    const message = sanitizeError(
      new Error("Gmail request failed with ya29.secret-token for user"),
    );

    expect(message).not.toContain("ya29.secret-token");
    expect(message).not.toContain("ya29.");
    expect(message).toContain("[redacted-token]");
    expect(message).toContain("Gmail request failed");
  });

  it("redacts refresh tokens, API keys and authorization headers", () => {
    const message = sanitizeError(
      "refresh_token=1//abcDEF_refresh api_key=AIzaSyABCDEFGHIJKLMNOPQRSTUVWX Authorization: Bearer abc.def.ghi",
    );

    expect(message).not.toContain("1//abcDEF_refresh");
    expect(message).not.toContain("AIzaSyABCDEFGHIJKLMNOPQRSTUVWX");
    expect(message).not.toContain("abc.def.ghi");
  });

  it("truncates long messages to the maximum length", () => {
    const message = sanitizeError(new Error("x".repeat(2000)));

    expect(message).toHaveLength(MAX_ERROR_LENGTH);
    expect(message.endsWith("…")).toBe(true);
  });

  it("accepts strings and non-Error values", () => {
    expect(sanitizeError("boom")).toBe("boom");
    expect(sanitizeError({ code: 500 })).toBe('{"code":500}');
    expect(sanitizeError(undefined)).toBe("undefined");
  });

  it("collapses whitespace and control characters", () => {
    expect(sanitizeError(new Error("line one\n\nline\ttwo"))).toBe(
      "line one line two",
    );
  });

  it("never returns an empty message", () => {
    expect(sanitizeError(new Error("   "))).toBe("Error");
    expect(sanitizeError("")).toBe("Unknown error");
  });
});
