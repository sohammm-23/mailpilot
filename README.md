# mailpilot

> Working name. Free AI automations across your apps — written in plain English, built iPhone-first.

<p align="center">
  <img src="docs/automations-map.svg" alt="Animated transit map: six example automations run as coloured lines; four end at an iPhone where notifications appear" width="100%">
</p>

Type (or say) what you want:

- *"When I get a bank SMS saying debited, log it to my Expenses sheet and notify me"*
- *"Put my Amazon delivery dates on my calendar"*
- *"Star emails from recruiters about interviews"*
- *"Every Sunday at 8pm send me a summary of my week"*
- *"Summarize new videos from @veritasium and push them to me"*

mailpilot compiles that into a multi-step **workflow**, lets you **test it on recent data**, then runs it
automatically. Every side-effect is logged with a reason and can be **undone**.

## Integrations

| App | Triggers | Actions |
|---|---|---|
| **Gmail** | new email, search match, attachment, no reply after N days | star, label, archive, read/unread, send/reply/forward (typed recipients, 20/day, 60 s undo), trash, spam, unsubscribe, draft reply, search |
| **Google Calendar** | event starting soon, created, changed | create (incl. recurring/all-day), update, move, delete, find conflicts, list |
| **Google Sheets / Drive** | new row | append/find/update rows, summaries, save files & attachments (`drive.file` scope only) |
| **iPhone (Shortcuts)** | SMS/message, app opened/closed, arrive/leave, share sheet, NFC, Focus, battery, charger, home-screen button | reminder, on-device calendar event, notification, open URL, clipboard, speak, send SMS/iMessage |
| **Markets** | price alert (above/below/% move) | quote (stocks, indices, crypto) |
| **Push** (installable PWA) | — | notify your phone |
| **Schedule** | cron, daily, weekly | — |
| **YouTube / RSS / Reddit** | new video, new feed item | latest items for digests |
| **AI steps** | — | extract fields, classify, summarize |

Impossible requests (posting to Instagram/WhatsApp/X, reading other apps' notifications) are refused with a
clear reason; multi-part requests build the possible part and say what was skipped. Sending is guarded:
recipients must be typed by you, never taken from a message, and a workflow that replies to a sender can't
also read your other private data.

## How it works

```
English ──► compiler (2-stage: route → focused catalog) ──► validated workflow JSON
                                                                │
event sources ──► dispatch-event ──► run-workflow ──► steps (AI / filter / actions) ──► action log + undo
(Gmail sync, iOS webhook, schedules, feed/calendar/sheet scanners)
```

- **Free by default:** Gemini Flash-Lite → Groq fallback. Users can bring their own key (Gemini, OpenAI,
  Anthropic, Groq, OpenRouter, Ollama).
- **Trust modes** per automation: *Suggest* (log only) · *Ask first* (approve each action) · *Auto*.
- **Security:** email/SMS text is untrusted data — the LLM never chooses actions; fields like URLs, sheet
  names and recipients must be literal (can't come from message text); OAuth tokens and user API keys are
  encrypted at rest (AES-256-GCM); email bodies are never stored; SSRF-guarded feed fetcher; spreadsheet
  formula-injection guard.

## Stack

Next.js 16 (App Router) · TypeScript · Tailwind + shadcn/ui · Postgres + Drizzle · pg-boss · Better Auth
(Google) · Zod · Vitest (1,100+ tests).

## Run locally

```bash
npm install
cp .env.example .env.local        # fill in values — see docs/GOOGLE_SETUP.md
npm run db:migrate
npx tsx scripts/generate-vapid.ts # web push keys (written to .env.local)
npm run dev                       # web app on http://localhost:3000
npm run worker                    # background jobs (sync, workflows, schedules, scanners)
```

Useful scripts: `npm test`, `npm run typecheck`, `npx tsx scripts/eval-compiler.ts` (runs the 40-request
coverage suite against the real LLM pool), `npx tsx scripts/prompt-size.ts`.

## Status

Early development. Google sign-in runs in OAuth **testing mode** (≤100 test users, re-consent every 7
days). Progress: `docs/dashboard.html` · spec: `docs/PLAN.md`.
