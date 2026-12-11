import { eq } from "drizzle-orm";

import type { Database } from "@/lib/db";
import { googleAccounts, llmSettings } from "@/lib/db/schema";

/**
 * Settings reads. The encrypted API key is read only to compute `hasApiKey`;
 * it never leaves the server.
 */

export type LlmProvider = typeof llmSettings.$inferSelect.provider;

export type LlmSettingsView = {
  provider: LlmProvider;
  model: string | null;
  baseUrl: string | null;
  hasApiKey: boolean;
  updatedAt: Date;
};

export type GoogleAccountView = {
  email: string;
  lastSyncedAt: Date | null;
};

export async function getLlmSettings(
  db: Database,
  userId: string,
): Promise<LlmSettingsView | null> {
  const rows = await db
    .select({
      provider: llmSettings.provider,
      model: llmSettings.model,
      baseUrl: llmSettings.base_url,
      apiKeyEnc: llmSettings.api_key_enc,
      updatedAt: llmSettings.updated_at,
    })
    .from(llmSettings)
    .where(eq(llmSettings.user_id, userId))
    .limit(1);

  const row = rows[0];
  if (!row) return null;

  return {
    provider: row.provider,
    model: row.model,
    baseUrl: row.baseUrl,
    hasApiKey: Boolean(row.apiKeyEnc),
    updatedAt: row.updatedAt,
  };
}

export async function getGoogleAccount(
  db: Database,
  userId: string,
): Promise<GoogleAccountView | null> {
  const rows = await db
    .select({
      email: googleAccounts.google_email,
      lastSyncedAt: googleAccounts.last_synced_at,
    })
    .from(googleAccounts)
    .where(eq(googleAccounts.user_id, userId))
    .limit(1);

  const row = rows[0];
  if (!row) return null;

  return { email: row.email, lastSyncedAt: row.lastSyncedAt };
}
