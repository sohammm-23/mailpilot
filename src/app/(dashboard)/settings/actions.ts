"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";

import { encrypt } from "@/lib/crypto";
import { getDb } from "@/lib/db";
import { llmSettings } from "@/lib/db/schema";
import { requireUser } from "@/lib/session";

import { errorMessage, fail, ok, zodErrorMessage } from "../_lib/result";
import { saveLlmSettingsSchema } from "./schema";

/**
 * Save a user's BYOK settings. The key is write-only: when the form leaves the
 * key blank we keep the existing ciphertext instead of erasing it, and the key
 * is never returned to the browser.
 */
export async function saveLlmSettingsAction(
  input: unknown,
): Promise<{ ok: true; data: { hasApiKey: boolean } } | { ok: false; error: string }> {
  const user = await requireUser();
  const parsed = saveLlmSettingsSchema.safeParse(input);
  if (!parsed.success) return fail(zodErrorMessage(parsed.error));

  const { provider, model, apiKey, baseUrl } = parsed.data;
  const db = getDb();

  try {
    const [existing] = await db
      .select({
        provider: llmSettings.provider,
        apiKeyEnc: llmSettings.api_key_enc,
      })
      .from(llmSettings)
      .where(eq(llmSettings.user_id, user.id))
      .limit(1);

    const usesOwnKey = provider !== "default" && provider !== "ollama";
    const trimmedKey = apiKey.trim();
    // A blank key means "keep the saved one", but only for the same provider:
    // a Gemini key must never be silently reused for OpenAI.
    const savedKeyForProvider =
      existing?.provider === provider ? (existing.apiKeyEnc ?? null) : null;
    const apiKeyEnc = !usesOwnKey
      ? null
      : trimmedKey
        ? encrypt(trimmedKey)
        : savedKeyForProvider;

    const storedModel = provider === "default" ? null : model.trim() || null;
    const storedBaseUrl =
      provider === "ollama" || provider === "openrouter"
        ? baseUrl.trim() || null
        : null;

    await db
      .insert(llmSettings)
      .values({
        user_id: user.id,
        provider,
        model: storedModel,
        api_key_enc: apiKeyEnc,
        base_url: storedBaseUrl,
      })
      .onConflictDoUpdate({
        target: llmSettings.user_id,
        set: {
          provider,
          model: storedModel,
          api_key_enc: apiKeyEnc,
          base_url: storedBaseUrl,
        },
      });

    revalidatePath("/settings");
    return ok({ hasApiKey: Boolean(apiKeyEnc) });
  } catch (error) {
    return fail(errorMessage(error));
  }
}

/** Forget the saved key and go back to the shared free providers. */
export async function removeLlmKeyAction(): Promise<
  { ok: true; data: null } | { ok: false; error: string }
> {
  const user = await requireUser();

  try {
    await getDb()
      .delete(llmSettings)
      .where(eq(llmSettings.user_id, user.id));

    revalidatePath("/settings");
    return ok(null);
  } catch (error) {
    return fail(errorMessage(error));
  }
}
