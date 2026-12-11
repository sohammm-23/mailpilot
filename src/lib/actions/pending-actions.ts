import type { Action } from "@/lib/engine/rule-schema";

import { ActionNotAvailableError, type ActionExecutor } from "./types";

/**
 * Placeholders for actions that are part of the compiled rule schema but are
 * built in later milestones (M4 calendar, M5 Telegram/follow-ups). The registry
 * slots exist so enabling them is a one-line change here.
 *
 * They throw synchronously so the runner records a `failed` log row instead of
 * pretending the action ran; nothing else is affected because every action is
 * executed inside its own try/catch.
 */

export const createCalendarEventExecutor: ActionExecutor<
  Extract<Action, { type: "create_calendar_event" }>
> = {
  type: "create_calendar_event",
  execute() {
    throw new ActionNotAvailableError("Calendar events are coming soon");
  },
};

export const telegramNotifyExecutor: ActionExecutor<
  Extract<Action, { type: "telegram_notify" }>
> = {
  type: "telegram_notify",
  execute() {
    throw new ActionNotAvailableError("Telegram notifications are coming soon");
  },
};

export const followupReminderExecutor: ActionExecutor<
  Extract<Action, { type: "followup_reminder" }>
> = {
  type: "followup_reminder",
  execute() {
    throw new ActionNotAvailableError("Follow-up reminders are coming soon");
  },
};
