/**
 * Per-user rate limit for voice transcription. Reuses the same in-memory
 * sliding-window limiter as the iOS webhook: one Node process, protection
 * rather than exact accounting.
 */
import {
  createRateLimiter,
  type RateLimiter,
  type RateLimitResult,
} from "@/lib/ios/rate-limit";

export const VOICE_REQUESTS_PER_MINUTE = 20;

export function createVoiceRateLimiter(): RateLimiter {
  return createRateLimiter({
    limit: VOICE_REQUESTS_PER_MINUTE,
    windowMs: 60_000,
  });
}

let limiter: RateLimiter = createVoiceRateLimiter();

export function checkVoiceRateLimit(
  userId: string,
  now: Date = new Date(),
): RateLimitResult {
  return limiter.consume(userId, now);
}

/** Test helper: start with a fresh window. */
export function resetVoiceRateLimiter(): void {
  limiter = createVoiceRateLimiter();
}
