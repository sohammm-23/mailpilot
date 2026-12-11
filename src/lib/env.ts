import { z } from "zod";

/**
 * Server-side environment schema. Everything here must stay server-only —
 * never import this module from a client component.
 *
 * Empty strings (as written by `.env.example`) are treated as "not set", so
 * placeholders in `.env.local` do not fail validation.
 */
const emptyToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

const optionalString = z.preprocess(emptyToUndefined, z.string().optional());

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  BETTER_AUTH_SECRET: z
    .string()
    .min(32, "BETTER_AUTH_SECRET must be at least 32 characters"),
  BETTER_AUTH_URL: z.preprocess(
    emptyToUndefined,
    z.string().url().default("http://localhost:3000"),
  ),
  // Required to enable Google sign-in. Left optional so the app and worker can
  // boot before OAuth credentials exist; use `requireGoogleCredentials()` at
  // the point where sign-in is configured.
  GOOGLE_CLIENT_ID: optionalString,
  GOOGLE_CLIENT_SECRET: optionalString,
  ENCRYPTION_KEY: z.preprocess(
    emptyToUndefined,
    z
      .string({
        error: "ENCRYPTION_KEY is required",
      })
      .regex(
        /^[0-9a-fA-F]{64}$/,
        "ENCRYPTION_KEY must be 64 hex chars (32 bytes). Generate one with `openssl rand -hex 32`.",
      )
      .transform((value) => Buffer.from(value, "hex")),
  ),
  GEMINI_API_KEY: optionalString,
  GROQ_API_KEY: optionalString,
  TELEGRAM_BOT_TOKEN: optionalString,
  GMAIL_PUBSUB_TOPIC: optionalString,
  // Web Push (VAPID). Optional so the app and worker boot without them; push
  // features report "not configured" until all three are set. Generate a pair
  // with `npx tsx scripts/generate-vapid.ts`.
  PUSH_VAPID_PUBLIC_KEY: optionalString,
  PUSH_VAPID_PRIVATE_KEY: optionalString,
  PUSH_VAPID_SUBJECT: optionalString,
});

export type Env = z.infer<typeof envSchema>;

let cached: Env | undefined;

/**
 * Lazily parse and validate `process.env`, caching the result. Deferring the
 * parse keeps test imports safe when secrets are not set — only code that
 * actually needs env values will throw.
 */
export function getEnv(): Env {
  if (cached) return cached;

  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    throw new Error(
      `Invalid environment variables:\n${z.prettifyError(parsed.error)}`,
    );
  }

  cached = parsed.data;
  return cached;
}

export type PushVapidConfig = {
  publicKey: string;
  privateKey: string;
  /** `mailto:` address or `https://` URL identifying the sender. */
  subject: string;
};

const VAPID_SUBJECT_PATTERN = /^(mailto:.+|https:\/\/.+)$/i;

/**
 * The VAPID configuration, or `null` when push is not set up. Callers that
 * send notifications should use this; callers that only render UI can use it
 * to show a "not configured" state.
 */
export function getPushVapidConfig(): PushVapidConfig | null {
  const { PUSH_VAPID_PUBLIC_KEY, PUSH_VAPID_PRIVATE_KEY, PUSH_VAPID_SUBJECT } =
    getEnv();
  if (!PUSH_VAPID_PUBLIC_KEY || !PUSH_VAPID_PRIVATE_KEY || !PUSH_VAPID_SUBJECT) {
    return null;
  }
  if (!VAPID_SUBJECT_PATTERN.test(PUSH_VAPID_SUBJECT)) {
    throw new Error(
      "PUSH_VAPID_SUBJECT must be a mailto: address or an https:// URL",
    );
  }
  return {
    publicKey: PUSH_VAPID_PUBLIC_KEY,
    privateKey: PUSH_VAPID_PRIVATE_KEY,
    subject: PUSH_VAPID_SUBJECT,
  };
}

/** Throws a helpful error if push is not configured. */
export function requirePushVapidConfig(): PushVapidConfig {
  const config = getPushVapidConfig();
  if (!config) {
    throw new Error(
      "Push notifications are not configured: set PUSH_VAPID_PUBLIC_KEY, PUSH_VAPID_PRIVATE_KEY and PUSH_VAPID_SUBJECT",
    );
  }
  return config;
}

/** Throws a helpful error if Google OAuth credentials are not configured. */
export function requireGoogleCredentials(): {
  clientId: string;
  clientSecret: string;
} {
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET } = getEnv();
  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) {
    throw new Error(
      "Google sign-in is not configured: set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET",
    );
  }
  return { clientId: GOOGLE_CLIENT_ID, clientSecret: GOOGLE_CLIENT_SECRET };
}

/** Test helper: forget the cached env so the next `getEnv()` re-reads `process.env`. */
export function resetEnvCache(): void {
  cached = undefined;
}
