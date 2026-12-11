import type { Action } from "@/lib/engine/rule-schema";
import { extractEvent } from "@/lib/extract/event";
import {
  createEvent,
  deleteEvent,
  findConflicts,
  getPrimaryTimeZone,
} from "@/lib/google/calendar";

import {
  ActionStateError,
  type ActionContext,
  type ActionExecutor,
  type ActionResult,
} from "./types";

/** Undo payload for a created event: `{ eventId }`. */
export type CalendarUndoPayload = {
  eventId?: string;
};

function requiredEventId(payload: Record<string, unknown>): string {
  const eventId = payload.eventId;
  if (typeof eventId !== "string" || eventId.length === 0) {
    throw new ActionStateError(
      "Undo payload is missing the calendar event id",
    );
  }
  return eventId;
}

/**
 * `create_calendar_event`:
 * 1. read the user's time zone,
 * 2. ask the LLM to extract the event (fixed schema, email is untrusted data),
 * 3. check for conflicts (still create, but mention them in the summary),
 * 4. create the event and store `{ eventId }` for undo.
 */
export const createCalendarEventExecutor: ActionExecutor<
  Extract<Action, { type: "create_calendar_event" }>
> = {
  type: "create_calendar_event",

  async execute(_action, ctx: ActionContext): Promise<ActionResult> {
    if (!ctx.calendar) {
      throw new ActionStateError("Calendar is not available for this action");
    }
    if (!ctx.llm) {
      throw new ActionStateError(
        "An LLM provider is required to create calendar events",
      );
    }

    const now = new Date();
    const userTimeZone = await getPrimaryTimeZone(ctx.calendar);
    const event = await extractEvent(ctx.email, ctx.llm, {
      now,
      userTimeZone,
    });

    if (!event) {
      throw new ActionStateError("no meeting details found in this email");
    }

    const conflicts = await findConflicts(
      ctx.calendar,
      event.start,
      event.end,
    );

    const created = await createEvent(ctx.calendar, event);

    const conflictNote =
      conflicts.length > 0
        ? `; conflicts with ${conflicts.length} existing ${
            conflicts.length === 1 ? "event" : "events"
          }`
        : "";

    return {
      undoPayload: { eventId: created.eventId },
      summary: `created calendar event "${event.title}"${conflictNote}`,
    };
  },

  async undo(payload, ctx) {
    if (!ctx.calendar) {
      throw new ActionStateError("Calendar is not available for this action");
    }
    await deleteEvent(ctx.calendar, requiredEventId(payload));
  },
};
