import { z } from "zod";

import type { ActionStatus } from "@/lib/queries/activity";

/**
 * Activity page filters and the undo action input.
 *
 * Search params arrive as `string | string[] | undefined`, so the parser
 * silently falls back to "all statuses, first page" instead of throwing.
 */

export const ACTIVITY_STATUSES = [
  "suggested",
  "pending",
  "done",
  "failed",
  "undone",
] as const satisfies readonly ActionStatus[];

export const activityStatusSchema = z.enum(ACTIVITY_STATUSES);
export const activityPageSchema = z.coerce.number().int().min(0);

export type ActivityFilters = {
  status?: ActionStatus;
  page: number;
};

export function parseActivityFilters(input: {
  status?: string;
  page?: string;
}): ActivityFilters {
  const status = activityStatusSchema.safeParse(input.status);
  const page = activityPageSchema.safeParse(input.page);

  return {
    status: status.success ? status.data : undefined,
    page: page.success ? page.data : 0,
  };
}

export const undoActionInputSchema = z.object({
  actionLogId: z.uuid("That action id is not valid."),
});
