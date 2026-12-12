/**
 * Starter coverage suite: realistic day-to-day requests across the planned
 * integrations, including Indian-context SMS/email (UPI, debited, PNR,
 * IRCTC). These are the requests the compiler must keep compiling as catalogs
 * evolve. Run against a real model with `npx tsx scripts/eval-compiler.ts`.
 */
import type { CoverageCase } from "@/lib/workflow/compiler/coverage";

export const COVERAGE_CASES: CoverageCase[] = [
  // Gmail -------------------------------------------------------------------
  {
    id: "gmail-recruiter-star",
    request: "Star emails from recruiters about interview invitations",
    expect: {
      status: "ok",
      triggerType: "gmail.new_email",
      mustIncludeSteps: ["ai.classify", "gmail.star"],
    },
  },
  {
    id: "gmail-amazon-label",
    request: "Label emails from amazon.in as Orders",
    expect: {
      status: "ok",
      triggerType: "gmail.new_email",
      mustIncludeSteps: ["gmail.add_label"],
    },
  },
  {
    id: "gmail-bank-bill-push",
    request: "When my bank emails a credit card bill, push me the amount due",
    expect: {
      status: "ok",
      triggerType: "gmail.new_email",
      mustIncludeSteps: ["push.notify"],
    },
  },
  {
    id: "gmail-irctc-calendar",
    request: "When IRCTC emails my ticket, add the journey date to my calendar",
    expect: {
      status: "ok",
      triggerType: "gmail.new_email",
      mustIncludeSteps: ["ai.extract", "calendar.create_event"],
    },
  },
  {
    id: "gmail-swiggy-sheet",
    request: "When Swiggy emails a receipt, add it to my Expenses sheet",
    expect: {
      status: "ok",
      triggerType: "gmail.new_email",
      mustIncludeSteps: ["ai.extract", "sheets.append_row"],
    },
  },
  {
    id: "gmail-unsubscribe",
    request: "Unsubscribe me from promotional newsletters",
    expect: {
      status: "ok",
      triggerType: "gmail.new_email",
      mustIncludeSteps: ["gmail.unsubscribe"],
    },
  },
  {
    id: "gmail-forward-invoice",
    request: "Forward invoices to my accountant",
    expect: { status: "needs_info" },
  },
  {
    id: "gmail-amazon-star-forward",
    request:
      "When I get an Amazon email, star it and forward it to wife@example.com",
    expect: {
      status: "ok",
      triggerType: "gmail.new_email",
      mustIncludeSteps: ["gmail.star", "gmail.forward"],
    },
  },
  {
    id: "gmail-delete-otp",
    request: "Delete OTP emails after reading",
    expect: {
      status: "ok",
      triggerType: "gmail.new_email",
      mustIncludeSteps: ["gmail.trash"],
    },
  },
  {
    id: "gmail-forward-typed",
    request: "Forward invoice emails to ca@example.com",
    expect: {
      status: "ok",
      triggerType: "gmail.new_email",
      mustIncludeSteps: ["gmail.forward"],
    },
  },
  {
    id: "gmail-send-typed",
    request: "Every morning at 8am email me a good-morning note to me@example.com",
    expect: {
      status: "ok",
      triggerType: "schedule.*",
      mustIncludeSteps: ["gmail.send_email"],
    },
  },
  {
    id: "gmail-send-missing-recipient",
    request: "Email my landlord about the leaking tap",
    expect: { status: "needs_info" },
  },
  {
    id: "gmail-reply-thanks",
    request: "Reply 'thanks' to emails from acme.com",
    expect: {
      status: "ok",
      triggerType: "gmail.new_email",
      mustIncludeSteps: ["gmail.reply"],
    },
  },
  {
    id: "gmail-trash-promos",
    request: "Move promotional emails to trash",
    expect: {
      status: "ok",
      triggerType: "gmail.new_email",
      mustIncludeSteps: ["gmail.trash"],
    },
  },
  {
    id: "gmail-star-important",
    request: "Star important emails",
    expect: {
      alsoAccept: ["needs_info"],
      status: "ok",
      triggerType: "gmail.new_email",
      mustIncludeSteps: ["gmail.star"],
    },
  },

  // Google Calendar ---------------------------------------------------------
  {
    id: "calendar-weekday-standup",
    request: "Add a calendar event every weekday at 9:30am for my standup",
    expect: {
      status: "ok",
      // Best answer: one recurring weekday event, created once.
      triggerType: "core.run_once",
      mustIncludeSteps: ["calendar.create_event"],
    },
  },
  {
    id: "calendar-mom-birthday",
    request: "Create a calendar event for my mom's birthday on 12 March every year",
    expect: {
      status: "ok",
      triggerType: "core.run_once",
      mustIncludeSteps: ["calendar.create_event"],
    },
  },
  {
    id: "calendar-dentist-once",
    request: "Put a dentist appointment on Friday at 4pm",
    expect: {
      status: "ok",
      triggerType: "core.run_once",
      mustIncludeSteps: ["calendar.create_event"],
    },
  },
  {
    id: "calendar-clear-events",
    request: "Delete all events from my calendar",
    expect: { status: "unsupported" },
  },

  // iPhone Shortcuts: SMS, app open, share sheet, arrive --------------------
  {
    id: "ios-bank-sms-sheet",
    request:
      "When I get a bank SMS saying my account is debited, log it in my Expenses sheet",
    expect: {
      status: "ok",
      triggerType: "ios.message_received",
      mustIncludeSteps: ["ai.extract", "sheets.append_row"],
      mustNotIncludeSteps: ["gmail.add_label"],
    },
  },
  {
    id: "ios-upi-push",
    request: "Push me the amount and merchant when a UPI payment SMS arrives",
    expect: {
      status: "ok",
      triggerType: "ios.message_received",
      mustIncludeSteps: ["ai.extract", "push.notify"],
    },
  },
  {
    id: "ios-pnr-calendar",
    request: "When an SMS has a PNR, add my train trip to the calendar",
    expect: {
      status: "ok",
      triggerType: "ios.message_received",
      mustIncludeSteps: ["ai.extract", "calendar.create_event"],
    },
  },
  {
    id: "ios-otp-forward",
    // Forwarding SMS content to email is now possible, but the request gives no
    // address the user typed, so the compiler must ask.
    request: "Forward SMS OTPs to my email",
    expect: { status: "needs_info", alsoAccept: ["unsupported"] },
  },
  {
    id: "ios-sms-reply",
    request: "Reply 'I'm driving' to anyone who texts me while driving",
    expect: {
      status: "ok",
      triggerType: "ios.message_received",
      mustIncludeSteps: ["ios.reply_to_sender"],
    },
  },
  {
    id: "ios-share-sheet",
    request: "When I share a link from Safari, save it to my Reading List sheet",
    expect: {
      status: "ok",
      triggerType: "ios.shared",
      mustIncludeSteps: ["sheets.append_row"],
    },
  },
  {
    id: "ios-app-open-reminder",
    request: "When I open my banking app, push me a reminder to pay rent",
    expect: {
      status: "ok",
      triggerType: "ios.app_opened",
      mustIncludeSteps: ["push.notify"],
    },
  },
  {
    id: "ios-arrive-attendance",
    request: "When I arrive at the office, log the time in my Attendance sheet",
    expect: {
      status: "ok",
      triggerType: "ios.arrived",
      mustIncludeSteps: ["sheets.append_row"],
    },
  },
  {
    id: "ios-read-whatsapp",
    request: "Read my WhatsApp notifications and summarize them",
    expect: { status: "unsupported" },
  },
  {
    id: "ios-low-battery",
    request: "When battery drops below 20%, push me a warning",
    expect: {
      status: "ok",
      triggerType: "ios.battery_level",
      mustIncludeSteps: ["push.notify"],
    },
  },
  {
    id: "ios-send-message",
    request: "When I leave the office, text Mom 'I'll be late'",
    expect: {
      status: "ok",
      triggerType: "ios.left",
      mustIncludeSteps: ["ios.send_message"],
    },
  },
  {
    id: "ios-charger-reminder",
    request: "When I plug in my charger, push me a reminder to sleep",
    expect: {
      status: "ok",
      triggerType: "ios.charger",
      mustIncludeSteps: ["push.notify"],
    },
  },

  // Google Sheets -----------------------------------------------------------
  {
    id: "sheets-debit-sms",
    request: "Add a row to my Expenses sheet for every debit SMS",
    expect: {
      status: "ok",
      triggerType: "ios.message_received",
      mustIncludeSteps: ["sheets.append_row"],
    },
  },
  {
    id: "sheets-create-spreadsheet",
    request: "Create a new spreadsheet for my expenses",
    expect: { status: "unsupported" },
  },
  {
    id: "sheets-email-summary",
    // Email sending now exists, but no typed recipient was given.
    request: "Read my sheet and email me a summary every Friday",
    expect: { status: "needs_info", alsoAccept: ["unsupported"] },
  },

  // Web Push ----------------------------------------------------------------
  {
    id: "push-daily-date",
    request: "Every day at 8am push me today's date and any reminders",
    expect: {
      status: "ok",
      triggerType: "schedule.cron",
      mustIncludeSteps: ["push.notify"],
      mustWarn: ["Skipped"],
    },
  },
  {
    id: "push-youtube-video",
    request: "Push me when my YouTube channel posts a new video",
    expect: {
      alsoAccept: ["needs_info"],
      status: "ok",
      triggerType: "youtube.new_video",
      mustIncludeSteps: ["push.notify"],
    },
  },
  {
    id: "push-every-email",
    request: "Send me a push notification every time I get an email",
    expect: {
      status: "ok",
      triggerType: "gmail.new_email",
      mustIncludeSteps: ["push.notify"],
    },
  },
  {
    id: "push-stock-crash",
    request: "Push me when Bitcoin rises above $100,000",
    expect: {
      status: "ok",
      triggerType: "markets.price_alert",
      mustIncludeSteps: ["push.notify"],
    },
  },

  // Markets -----------------------------------------------------------------
  {
    id: "markets-nifty-alert",
    request: "Alert me if Nifty falls 3% today",
    expect: {
      status: "ok",
      triggerType: "markets.price_alert",
      mustIncludeSteps: ["push.notify"],
    },
  },
  {
    id: "markets-morning-digest",
    request: "Every morning at 8am push me the Nifty 50 and Bitcoin prices",
    expect: {
      status: "ok",
      triggerType: "schedule.*",
      mustIncludeSteps: ["markets.quote", "push.notify"],
    },
  },

  // Schedule ----------------------------------------------------------------
  {
    id: "schedule-weekly-summary",
    request: "Every Sunday at 8pm send me a summary of my week",
    expect: {
      alsoAccept: ["needs_info"],
      status: "ok",
      triggerType: "schedule.cron",
      mustIncludeSteps: ["ai.summarize", "push.notify"],
    },
  },
  {
    id: "schedule-weight-log",
    request: "Every morning log my weight",
    expect: { status: "needs_info", alsoAccept: ["unsupported"] },
  },
  {
    id: "schedule-expense-reminder",
    request: "Remind me every day at 10pm to log my expenses",
    expect: {
      status: "ok",
      triggerType: "schedule.*",
      mustIncludeSteps: ["push.notify"],
    },
  },

  // YouTube -----------------------------------------------------------------
  {
    id: "youtube-summary-push",
    request: "Summarize new videos from my YouTube channel and push them to me",
    expect: {
      alsoAccept: ["needs_info"],
      status: "ok",
      triggerType: "youtube.new_video",
      mustIncludeSteps: ["ai.summarize", "push.notify"],
    },
  },
  {
    id: "youtube-download",
    request: "Download YouTube videos to my phone",
    expect: { status: "unsupported" },
  },
  {
    id: "youtube-reply-comments",
    request: "Reply to YouTube comments automatically",
    expect: { status: "unsupported" },
  },

  // Cross-app / ambiguous ---------------------------------------------------
  {
    id: "needs-info-expenses",
    request: "Log my expenses",
    expect: { status: "needs_info" },
  },
  {
    id: "needs-info-receipts",
    // Ambiguous, but "label receipt emails" is a reasonable reading (eval run 1
    // compiled gmail.new_email → ai.classify → filter → gmail.add_label).
    request: "Save my receipts",
    expect: { status: "ok", alsoAccept: ["needs_info"], triggerType: "gmail.new_email" },
  },
  {
    id: "gmail-autoreply-calendar",
    // Exfiltration guard: replying to whoever emails with calendar data would
    // expose the user's availability. Ask for an address they type instead.
    request: "Auto-reply to emails with my free slots this week",
    expect: { status: "needs_info", alsoAccept: ["unsupported"] },
  },
  {
    id: "unsupported-instagram-youtube",
    request: "Post on Instagram when I upload to YouTube",
    expect: { status: "unsupported" },
  },
];
