"use server";

import { revalidatePath } from "next/cache";

import { approveForUser, rejectForUser } from "@/lib/pipeline/services";
import { requireUser } from "@/lib/session";

import { errorMessage, fail, ok, zodErrorMessage } from "../_lib/result";
import { approvalActionInputSchema } from "./schema";

/**
 * Approve / reject a pending action. `approveForUser` and `rejectForUser`
 * already enforce ownership; the session id is the only identity we pass.
 */

function revalidateDecisionPaths(): void {
  revalidatePath("/approvals");
  revalidatePath("/activity");
  // The approvals badge lives in the shared layout.
  revalidatePath("/", "layout");
}

export async function approveAction(
  input: unknown,
): Promise<
  | {
      ok: true;
      data: {
        status: "done" | "failed";
        summary: string;
        error?: string;
      };
    }
  | { ok: false; error: string }
> {
  const user = await requireUser();
  const parsed = approvalActionInputSchema.safeParse(input);
  if (!parsed.success) return fail(zodErrorMessage(parsed.error));

  try {
    const result = await approveForUser(user.id, parsed.data.actionLogId);
    revalidateDecisionPaths();
    return ok({
      status: result.status,
      summary: result.summary,
      ...(result.error ? { error: result.error } : {}),
    });
  } catch (error) {
    return fail(errorMessage(error));
  }
}

export async function rejectAction(
  input: unknown,
): Promise<
  { ok: true; data: { status: "undone" } } | { ok: false; error: string }
> {
  const user = await requireUser();
  const parsed = approvalActionInputSchema.safeParse(input);
  if (!parsed.success) return fail(zodErrorMessage(parsed.error));

  try {
    await rejectForUser(user.id, parsed.data.actionLogId);
    revalidateDecisionPaths();
    return ok({ status: "undone" });
  } catch (error) {
    return fail(errorMessage(error));
  }
}
