import { and, eq } from "drizzle-orm";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { decryptOAuthToken } from "better-auth/oauth2";

import { encrypt } from "@/lib/crypto";
import { getDb } from "@/lib/db";
import {
  account,
  googleAccounts,
  session,
  user,
  verification,
} from "@/lib/db/schema";
import { getEnv } from "@/lib/env";

/**
 * Scopes requested at sign-in. Gmail + Calendar are requested up front so the
 * worker never has to send the user through a second consent screen. Keep this
 * list in sync with the APIs enabled in the Google Cloud project.
 */
export const GOOGLE_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.freebusy",
  // Needed by getPrimaryTimeZone() (calendar.settings.get "timezone").
  "https://www.googleapis.com/auth/calendar.settings.readonly",
  // Sheets + Drive integrations: ONLY files mailpilot creates or the user
  // explicitly opens with it — never the rest of the user's Drive.
  "https://www.googleapis.com/auth/drive.file",
] as const;

function googleCredentials(): { clientId: string; clientSecret: string } | null {
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET } = getEnv();
  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) return null;
  return { clientId: GOOGLE_CLIENT_ID, clientSecret: GOOGLE_CLIENT_SECRET };
}

export function isGoogleConfigured(): boolean {
  return googleCredentials() !== null;
}

/**
 * Copy the Google refresh token from Better Auth's `account` row into
 * `google_accounts`, encrypted with our own `ENCRYPTION_KEY`.
 *
 * Better Auth stores the token encrypted (XChaCha20-Poly1305, keyed from
 * `BETTER_AUTH_SECRET`) because `account.encryptOAuthTokens` is enabled, so it
 * is decrypted with Better Auth's own helper before we re-encrypt it for the
 * worker. Called from the account/session create hooks below, which run after
 * the OAuth transaction commits and therefore see the final row.
 */
type OAuthTokenContext = Parameters<typeof decryptOAuthToken>[1];

async function syncGoogleAccount(
  userId: string,
  authContext: OAuthTokenContext | null | undefined,
): Promise<void> {
  const db = getDb();

  const [googleAccount] = await db
    .select({ refreshToken: account.refreshToken })
    .from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, "google")))
    .limit(1);

  if (!googleAccount?.refreshToken) return;

  const [dbUser] = await db
    .select({ email: user.email })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);

  if (!dbUser?.email) return;

  // Database hooks are also called outside an HTTP request (for example from
  // scripts using the internal adapter); fall back to the auth context then.
  const context =
    authContext ??
    ((await auth.$context) as unknown as OAuthTokenContext);

  const refreshToken = await decryptOAuthToken(
    googleAccount.refreshToken,
    context,
  );
  if (!refreshToken) return;

  const refreshTokenEnc = encrypt(refreshToken);

  await db
    .insert(googleAccounts)
    .values({
      user_id: userId,
      google_email: dbUser.email,
      refresh_token_enc: refreshTokenEnc,
    })
    .onConflictDoUpdate({
      target: googleAccounts.user_id,
      set: { google_email: dbUser.email, refresh_token_enc: refreshTokenEnc },
    });
}

async function safelySyncGoogleAccount(
  userId: string,
  authContext: OAuthTokenContext | null | undefined,
): Promise<void> {
  try {
    await syncGoogleAccount(userId, authContext);
  } catch (error) {
    // Never log tokens: only the error message (DB errors can echo params).
    const message = error instanceof Error ? error.message : "unknown error";
    console.error(
      `[auth] failed to store Google credentials for user ${userId}: ${message}`,
    );
  }
}

export const auth = betterAuth({
  appName: "mailpilot",
  baseURL: getEnv().BETTER_AUTH_URL,
  secret: getEnv().BETTER_AUTH_SECRET,
  database: drizzleAdapter(getDb(), {
    provider: "pg",
    schema: { user, session, account, verification },
  }),
  socialProviders: {
    google: {
      // Empty values only warn at boot; the before-hook below gives a clear
      // error if someone tries to sign in before credentials are configured.
      ...(googleCredentials() ?? { clientId: "", clientSecret: "" }),
      scope: [...GOOGLE_SCOPES],
      // We list openid/email/profile explicitly above, so drop the defaults.
      disableDefaultScope: true,
      accessType: "offline",
      prompt: "select_account consent",
    },
  },
  account: {
    // Encrypt access/refresh/ID tokens at rest in the `account` table.
    encryptOAuthTokens: true,
  },
  databaseHooks: {
    account: {
      create: {
        after: async (createdAccount, context) => {
          if (createdAccount.providerId !== "google") return;
          await safelySyncGoogleAccount(
            createdAccount.userId,
            context?.context,
          );
        },
      },
    },
    session: {
      create: {
        after: async (createdSession, context) => {
          await safelySyncGoogleAccount(
            createdSession.userId,
            context?.context,
          );
        },
      },
    },
  },
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== "/sign-in/social") return;
      if (ctx.body?.provider !== "google") return;
      if (googleCredentials()) return;

      throw new APIError("BAD_REQUEST", {
        code: "GOOGLE_NOT_CONFIGURED",
        message:
          "Google sign-in is not configured on this server. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET and restart the app.",
      });
    }),
  },
});

export type AuthSession = typeof auth.$Infer.Session;
