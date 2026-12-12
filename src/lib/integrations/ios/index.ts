import type { Integration } from "@/lib/workflow/types";

import { iosActions } from "./actions";
import { iosTriggers } from "./triggers";

/**
 * iPhone Shortcuts integration (id `ios`, connection `ios`).
 *
 * Events arrive on `POST /api/ios/event` with a per-user bearer token. Actions
 * are not performed by mailpilot: they are returned to the Shortcut as JSON
 * commands and the phone executes them.
 */
export const iosIntegration: Integration = {
  id: "ios",
  title: "iPhone Shortcuts",
  description:
    "React to iPhone events forwarded by Shortcuts (messages, apps, places, NFC, focus, battery, charger, share sheet, home-screen buttons) and send commands back to the phone (messages, reminders, calendar events, notifications, URLs, clipboard, speech).",
  connection: "ios",
  triggers: iosTriggers,
  actions: iosActions,
  limitations: [
    "Can't read other apps' notifications or run without a Shortcuts automation; WhatsApp/Instagram contents aren't accessible",
    "Cannot install Shortcuts for you. Each trigger takes about two minutes to set up once on the phone.",
    "Message text is only available when iOS exposes it to the Shortcuts Messages automation.",
    "The share sheet supports text, links and page titles for now; images and files are not parsed.",
    "mailpilot never sends a text message itself: the phone runs Shortcuts' \"Send Message\" action, and iOS may ask you to confirm before it is delivered.",
  ],
};
