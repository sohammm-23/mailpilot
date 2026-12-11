"use server";

import { revalidatePath } from "next/cache";

import { undoForUser } from "@/lib/pipeline/services";
import { requireUser } from "@/lib/session";

import { errorMessage, fail, ok, zodErrorMessage } from "../_lib/result";
import { undoActionInputSchema } from "./schema";

export async function undoActivityAction(
  input: unknown,
): Promise<
  | { ok: true; data: { alreadyUndone: boolean } }
  | { ok: false; error: string }
> {
  const user = await requireUser();
  const parsed = undoActionInputSchema.safeParse(input);
  if (!parsed.success) return fail(zodErrorMessage(parsed.error));

  try {
    // undoForUser verifies ownership before touching Gmail.
    const result = await undoForUser(user.id, parsed.data.actionLogId);
    revalidatePath("/activity");
    return ok({ alreadyUndone: result.alreadyUndone });
  } catch (error) {
    return fail(errorMessage(error));
  }
}
