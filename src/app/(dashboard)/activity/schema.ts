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

export const ACTIVITY_TABS = ["actions", "runs"] as const;
export const activityTabSchema = z.enum(ACTIVITY_TABS);
export type ActivityTab = z.infer<typeof activityTabSchema>;

/** Search params can be repeated; the parser only ever looks at the first. */
export function firstSearchParam(
  value: string | string[] | undefined,
): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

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

/** Unknown/missing tab values fall back to the action log. */
export function parseActivityTab(
  value: string | string[] | undefined,
): ActivityTab {
  const parsed = activityTabSchema.safeParse(firstSearchParam(value));
  return parsed.success ? parsed.data : "actions";
}

export const undoActionInputSchema = z.object({
  actionLogId: z.uuid("That action id is not valid."),
});
