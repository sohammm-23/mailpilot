import type { Integration } from "@/lib/workflow/types";

import { calendarActions } from "./actions";
import { calendarTriggers } from "./triggers";

/**
 * Google Calendar integration (id `calendar`, Google connection).
 *
 * Every write goes to the user's primary calendar with `sendUpdates: "none"`,
 * so workflows never email guests.
 */
export const calendarIntegration: Integration = {
  id: "calendar",
  title: "Google Calendar",
  description:
    "React to events starting, being created or changed, and create, move, update or delete events on your primary calendar.",
  connection: "google",
  triggers: calendarTriggers,
  actions: calendarActions,
  limitations: [
    "Cannot invite or email attendees automatically — Google is always called with sendUpdates `none`.",
    "Cannot access other people's calendars, only your own primary calendar.",
    "Deleted events restored by undo get a new Google event id.",
  ],
};
