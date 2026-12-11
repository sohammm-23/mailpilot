/**
 * Tiny in-memory sliding-window rate limiter for the iOS webhook.
 *
 * The webhook runs on a single Node process; a per-process limiter is enough to
 * stop a runaway Shortcut or a token-guessing loop. It is intentionally not
 * shared between processes — the goal is protection, not exact accounting.
 */

export type RateLimitResult = {
  allowed: boolean;
  /** Requests left in the current window (0 when denied). */
  remaining: number;
  /** Seconds until the oldest request leaves the window (0 when allowed). */
  retryAfterSeconds: number;
};

export type RateLimiter = {
  consume(key: string, now?: Date): RateLimitResult;
};

export type RateLimiterOptions = {
  /** Maximum requests per window. Default 60. */
  limit?: number;
  /** Window length in milliseconds. Default 60_000 (one minute). */
  windowMs?: number;
};

export function createRateLimiter(
  options: RateLimiterOptions = {},
): RateLimiter {
  const limit = options.limit ?? 60;
  const windowMs = options.windowMs ?? 60_000;
  const hits = new Map<string, number[]>();

  return {
    consume(key, now = new Date()) {
      const at = now.getTime();
      const cutoff = at - windowMs;
      const recent = (hits.get(key) ?? []).filter(
        (timestamp) => timestamp > cutoff,
      );

      if (recent.length >= limit) {
        hits.set(key, recent);
        const oldest = recent[0] ?? at;
        return {
          allowed: false,
          remaining: 0,
          retryAfterSeconds: Math.max(
            1,
            Math.ceil((oldest + windowMs - at) / 1000),
          ),
        };
      }

      recent.push(at);
      hits.set(key, recent);
      return {
        allowed: true,
        remaining: Math.max(0, limit - recent.length),
        retryAfterSeconds: 0,
      };
    },
  };
}
