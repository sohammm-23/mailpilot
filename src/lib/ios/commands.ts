/**
 * Commands returned to an iPhone Shortcut.
 *
 * A workflow triggered by an iOS event runs synchronously inside the webhook
 * request. Every `ios.*` action does not touch the phone directly — it pushes
 * one of these plain-JSON commands into a collector, and the webhook returns
 * them in its HTTP response. The Shortcut then iterates `commands` and performs
 * each one with native actions ("Get Dictionary Value" → "Repeat with Each" →
 * "If type is …").
 *
 * Wire format (each entry in the response's `commands` array):
 *
 *   { "type": "reminder",      "title", "notes"?, "due"?, "list"? }
 *   { "type": "calendar_event","title", "start", "end"?, "allDay"?, "notes"? }
 *   { "type": "notification",  "title", "body" }
 *   { "type": "open_url",      "url" }
 *   { "type": "clipboard",     "text" }
 *   { "type": "speak",         "text" }
 *   { "type": "send_message",  "to", "text" }
 *
 * Optional keys are omitted (never sent as `null`) so a Shortcut can always
 * use "Get Dictionary Value" for a key it knows about on that command type.
 *
 * `send_message` is the only outbound-message command. mailpilot never sends
 * the message itself: the phone runs Shortcuts' "Send Message" action, and iOS
 * may still ask the user to confirm before it is delivered.
 */

export type IosReminderCommand = {
  type: "reminder";
  title: string;
  notes?: string;
  /** ISO 8601 datetime; Shortcuts accepts it in the "Due Date" field. */
  due?: string;
  /** Reminder list name (optional). */
  list?: string;
};

export type IosCalendarEventCommand = {
  type: "calendar_event";
  title: string;
  /** ISO 8601 datetime. */
  start: string;
  /** ISO 8601 datetime; omitted for a one-hour default event. */
  end?: string;
  allDay?: boolean;
  notes?: string;
};

export type IosNotificationCommand = {
  type: "notification";
  title: string;
  body: string;
};

export type IosOpenUrlCommand = {
  type: "open_url";
  url: string;
};

export type IosClipboardCommand = {
  type: "clipboard";
  text: string;
};

export type IosSpeakCommand = {
  type: "speak";
  text: string;
};

export type IosSendMessageCommand = {
  type: "send_message";
  /** A phone number or contact name the user typed (never parsed from SMS text). */
  to: string;
  /** Message body. */
  text: string;
};

export type IosCommand =
  | IosReminderCommand
  | IosCalendarEventCommand
  | IosNotificationCommand
  | IosOpenUrlCommand
  | IosClipboardCommand
  | IosSpeakCommand
  | IosSendMessageCommand;

/**
 * Per-run command sink. One collector is created for each workflow run so
 * commands from different automations are never mixed up.
 */
export type IosCommandCollector = {
  push(command: IosCommand): void;
  /** Snapshot of the commands pushed so far, in execution order. */
  list(): readonly IosCommand[];
};

export function createIosCommandCollector(): IosCommandCollector {
  const commands: IosCommand[] = [];
  return {
    push(command) {
      commands.push(command);
    },
    list() {
      return [...commands];
    },
  };
}
