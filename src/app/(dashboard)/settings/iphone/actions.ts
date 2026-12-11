"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { errorMessage, fail, ok, zodErrorMessage } from "@/app/(dashboard)/_lib/result";
import { getDb } from "@/lib/db";
import {
  createDrizzleIosTokenStore,
  createToken,
  revokeToken,
} from "@/lib/ios/tokens";
import { requireUser } from "@/lib/session";

const createInputSchema = z.object({
  label: z.string().trim().max(80).optional().default(""),
});

export type CreatedIosToken = {
  token: string;
  id: string;
  label: string | null;
  createdAt: string;
};

/**
 * Create a webhook token. The plaintext value is returned once, in this server
 * action's response, and never stored or returned again.
 */
export async function createIosTokenAction(
  input: unknown,
): Promise<{ ok: true; data: CreatedIosToken } | { ok: false; error: string }> {
  const user = await requireUser();
  const parsed = createInputSchema.safeParse(input);
  if (!parsed.success) return fail(zodErrorMessage(parsed.error));

  try {
    const store = createDrizzleIosTokenStore(getDb());
    const { token, record } = await createToken(
      store,
      user.id,
      parsed.data.label,
    );
    revalidatePath("/settings/iphone");
    return ok({
      token,
      id: record.id,
      label: record.label,
      createdAt: record.createdAt.toISOString(),
    });
  } catch (error) {
    return fail(errorMessage(error));
  }
}

const revokeInputSchema = z.object({
  id: z.string().uuid(),
});

export async function revokeIosTokenAction(
  input: unknown,
): Promise<{ ok: true; data: null } | { ok: false; error: string }> {
  const user = await requireUser();
  const parsed = revokeInputSchema.safeParse(input);
  if (!parsed.success) return fail(zodErrorMessage(parsed.error));

  try {
    const store = createDrizzleIosTokenStore(getDb());
    const revoked = await revokeToken(store, user.id, parsed.data.id);
    if (!revoked) return fail("That token was not found or was already revoked.");
    revalidatePath("/settings/iphone");
    return ok(null);
  } catch (error) {
    return fail(errorMessage(error));
  }
}
