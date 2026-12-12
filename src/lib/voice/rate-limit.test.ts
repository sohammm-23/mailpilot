import { describe, expect, it } from "vitest";

import {
  createVoiceRateLimiter,
  VOICE_REQUESTS_PER_MINUTE,
} from "@/lib/voice/rate-limit";

describe("voice rate limiter", () => {
  it(`allows ${VOICE_REQUESTS_PER_MINUTE} requests per minute`, () => {
    const limiter = createVoiceRateLimiter();
    const now = new Date("2026-01-01T10:00:00Z");

    for (let i = 0; i < VOICE_REQUESTS_PER_MINUTE; i += 1) {
      expect(limiter.consume("user-1", now).allowed).toBe(true);
    }

    const denied = limiter.consume("user-1", now);
    expect(denied.allowed).toBe(false);
    expect(denied.remaining).toBe(0);
    expect(denied.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("keeps separate buckets per user", () => {
    const limiter = createVoiceRateLimiter();
    const now = new Date("2026-01-01T10:00:00Z");

    for (let i = 0; i < VOICE_REQUESTS_PER_MINUTE; i += 1) {
      limiter.consume("user-1", now);
    }

    expect(limiter.consume("user-1", now).allowed).toBe(false);
    expect(limiter.consume("user-2", now).allowed).toBe(true);
  });

  it("resets after the window", () => {
    const limiter = createVoiceRateLimiter();
    const first = new Date("2026-01-01T10:00:00Z");

    for (let i = 0; i < VOICE_REQUESTS_PER_MINUTE; i += 1) {
      limiter.consume("user-1", first);
    }
    expect(limiter.consume("user-1", first).allowed).toBe(false);

    const later = new Date(first.getTime() + 60_001);
    expect(limiter.consume("user-1", later).allowed).toBe(true);
  });
});
