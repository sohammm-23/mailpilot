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
    request: "Unsubscribe me from newsletters",
    expect: { status: "unsupported" },
  },
  {
    id: "gmail-forward-invoice",
    request: "Forward invoices to my accountant",
    expect: { status: "unsupported" },
  },
  {
    id: "gmail-amazon-star-forward",
    request: "When I get an Amazon email, star it and forward it to my wife",
    expect: {
      status: "ok",
      triggerType: "gmail.new_email",
      mustIncludeSteps: ["gmail.star"],
      mustWarn: ["Skipped"],
    },
  },
  {
    id: "gmail-delete-otp",
    request: "Delete OTP emails automatically",
    expect: { status: "unsupported" },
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
    request: "Forward SMS OTPs to my email",
    expect: { status: "unsupported" },
  },
  {
    id: "ios-sms-reply",
    request: "Reply to SMS messages automatically",
    expect: { status: "unsupported" },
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
    request: "When my battery drops below 20%, push me a warning",
    expect: { status: "unsupported" },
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
    request: "Read my sheet and email me a summary every Friday",
    expect: { status: "unsupported" },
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
    request: "Send me a push notification when the stock market crashes",
    expect: { status: "unsupported" },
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
    id: "unsupported-instagram-youtube",
    request: "Post on Instagram when I upload to YouTube",
    expect: { status: "unsupported" },
  },
];
