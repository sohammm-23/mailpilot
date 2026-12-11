import { desc, eq } from "drizzle-orm";
import { google } from "googleapis";
import type { Auth } from "googleapis";

import { decrypt } from "@/lib/crypto";
import { db } from "@/lib/db";
import { googleAccounts } from "@/lib/db/schema";
import { requireGoogleCredentials } from "@/lib/env";

/** Thrown when a user has no stored Google account / refresh token. */
export class GoogleNotConnectedError extends Error {
  readonly code = "GOOGLE_NOT_CONNECTED";

  constructor(readonly userId: string) {
    super("Google account is not connected for this user");
    this.name = "GoogleNotConnectedError";
  }
}

/**
 * Build an OAuth2 client from a refresh token. Pure aside from reading the
 * Google client id/secret from env; no database and no network access.
 *
 * googleapis refreshes the access token automatically (and caches it on the
 * client) when a request is made with `{ refresh_token }` credentials.
 */
export function buildOAuthClient(refreshToken: string): Auth.OAuth2Client {
  const { clientId, clientSecret } = requireGoogleCredentials();

  const client = new google.auth.OAuth2({ clientId, clientSecret });
  client.setCredentials({ refresh_token: refreshToken });
  return client;
}

/**
 * Load the user's stored Google refresh token, decrypt it, and return a
 * googleapis client that will mint/refresh access tokens on demand.
 */
export async function getGoogleClientForUser(
  userId: string,
): Promise<Auth.OAuth2Client> {
  const rows = await db
    .select({ refreshTokenEnc: googleAccounts.refresh_token_enc })
    .from(googleAccounts)
    .where(eq(googleAccounts.user_id, userId))
    .orderBy(desc(googleAccounts.created_at))
    .limit(1);

  const row = rows[0];
  if (!row?.refreshTokenEnc) {
    throw new GoogleNotConnectedError(userId);
  }

  let refreshToken: string;
  try {
    refreshToken = decrypt(row.refreshTokenEnc);
  } catch {
    // Do not include the ciphertext in the error.
    throw new Error("Failed to decrypt the stored Google refresh token");
  }

  return buildOAuthClient(refreshToken);
}
