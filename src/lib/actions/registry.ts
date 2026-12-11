import type { Action } from "@/lib/engine/rule-schema";

import {
  addLabelExecutor,
  archiveExecutor,
  markReadExecutor,
  starExecutor,
  unstarExecutor,
} from "./gmail-actions";
import { createCalendarEventExecutor } from "./calendar-action";
import {
  followupReminderExecutor,
  telegramNotifyExecutor,
} from "./pending-actions";
import type { ActionExecutor } from "./types";

type ExecutorFor<T extends Action["type"]> = ActionExecutor<
  Extract<Action, { type: T }>
>;

/**
 * One executor per action type. The `satisfies` clause is the exhaustiveness
 * check: adding a variant to `Action` without adding an entry here is a
 * TypeScript error, and so is an entry for an action that does not exist.
 */
const executors = {
  star: starExecutor,
  unstar: unstarExecutor,
  add_label: addLabelExecutor,
  archive: archiveExecutor,
  mark_read: markReadExecutor,
  create_calendar_event: createCalendarEventExecutor,
  telegram_notify: telegramNotifyExecutor,
  followup_reminder: followupReminderExecutor,
} satisfies { [T in Action["type"]]: ExecutorFor<T> };

export type RegisteredActionType = keyof typeof executors;

/** Every executable action type, derived from the registry itself. */
export const ACTION_TYPES = Object.keys(executors) as Action["type"][];

/**
 * Look up the executor for a runtime action type.
 *
 * The single widening cast is needed because TypeScript cannot correlate a
 * runtime discriminant with the narrowed parameter of its executor; the
 * `satisfies` clause above is what guarantees every key is present.
 */
export function getExecutor(type: Action["type"]): ActionExecutor {
  return executors[type] as ActionExecutor;
}

/** Narrow an untrusted value (e.g. a stored column) to a known action type. */
export function isActionType(value: unknown): value is Action["type"] {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(executors, value)
  );
}
