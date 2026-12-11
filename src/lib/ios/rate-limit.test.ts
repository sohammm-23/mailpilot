import { describe, expect, it } from "vitest";

import { createRateLimiter } from "./rate-limit";

const START = new Date("2026-06-01T10:00:00.000Z");

describe("rate limiter", () => {
  it("allows up to the limit inside the window", () => {
    const limiter = createRateLimiter({ limit: 2, windowMs: 60_000 });
    const first = limiter.consume("token:a", START);
    const second = limiter.consume("token:a", START);
    const third = limiter.consume("token:a", START);

    expect(first).toMatchObject({ allowed: true, remaining: 1 });
    expect(second).toMatchObject({ allowed: true, remaining: 0 });
    expect(third.allowed).toBe(false);
    expect(third.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("keys buckets independently", () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000 });
    expect(limiter.consume("a", START).allowed).toBe(true);
    expect(limiter.consume("b", START).allowed).toBe(true);
    expect(limiter.consume("a", START).allowed).toBe(false);
  });

  it("frees the bucket after the window slides", () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 1_000 });
    expect(limiter.consume("a", START).allowed).toBe(true);
    expect(limiter.consume("a", new Date(START.getTime() + 500)).allowed).toBe(false);
    expect(limiter.consume("a", new Date(START.getTime() + 1_001)).allowed).toBe(true);
  });
});
