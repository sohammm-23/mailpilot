# mailpilot — build spec (source of truth for all contributors)

> **v2 (current direction): read "## v2 — Integrations & workflows" at the bottom FIRST.** It
> supersedes the v1 "Rule format" section. v1 code (src/lib/engine, src/lib/actions) keeps working
> until it is migrated onto the workflow engine.

Free web app (iPhone-first, installable PWA): users write automations in plain English across many
apps ("when a bank SMS says debited, log it to my expense sheet", "put my Amazon delivery date on my
calendar"). Each is compiled to a multi-step workflow, can be dry-run, then runs automatically.
Every side-effect is logged with a reason and can be undone where possible.

## Fixed tech choices (do not change)
- Next.js (App Router) + TypeScript (strict), package manager **npm**
- Tailwind CSS + shadcn/ui
- Postgres (local: `postgres://soham@localhost:5432/mailpilot`, tests: `.../mailpilot_test`)
- Drizzle ORM + `postgres` (postgres-js) driver, drizzle-kit migrations in `/drizzle`
- pg-boss for background jobs (runs on the same Postgres)
- Better Auth for Google sign-in (offline access → refresh token)
- Zod for all validation; Vitest for tests
- googleapis package for Gmail + Calendar

## Process layout
- `npm run dev` → Next.js web app (UI, API routes, webhooks)
- `npm run worker` → long-running Node worker (tsx `src/worker/index.ts`): sync mail, evaluate rules,
  run actions, scheduled jobs

## Folder structure
```
src/
  app/                    Next.js routes
    (dashboard)/          automations, activity, approvals, settings pages
    api/                  route handlers (auth, webhooks/gmail, webhooks/telegram, ...)
  worker/                 index.ts + jobs/*.ts
  lib/
    env.ts                zod-validated env vars
    crypto.ts             AES-256-GCM encrypt/decrypt for tokens & API keys
    db/                   schema.ts, index.ts (client)
    google/               oauth.ts, gmail.ts, calendar.ts
    llm/                  types.ts, router.ts, providers/*.ts
    engine/               rule-schema.ts, compiler.ts, evaluator.ts, dry-run.ts
    actions/              index.ts registry + one file per action (execute + undo)
    queue.ts              pg-boss singleton + job names
  components/
```

## LLM strategy
- Default = free tiers, routed: **Gemini Flash-Lite** (Google AI Studio key) → on 429/5xx fall back
  to **Groq** (`openai/gpt-oss-20b`). Keys come from server env (shared free pool).
- Bring-your-own: user can save their own key (Gemini, OpenAI, Anthropic, Groq, OpenRouter) or an
  Ollama base URL; stored encrypted in `llm_settings`. If present, it is used instead of the pool.
- All providers implement one interface (see `src/lib/llm/types.ts`): `generateJSON<T>(zodSchema,
  messages)` returning validated output. Use plain `fetch` against each provider's HTTP API — no SDKs.
- Cost control: deterministic conditions first; all semantic questions for one email batched into
  ONE LLM call; results cached per (gmail message id, question hash).

## Security rules (mandatory)
- Email content is untrusted data. The LLM NEVER chooses actions. It only (a) compiles the user's
  own English into a rule, (b) answers yes/no questions about an email, (c) extracts fields into a
  fixed schema. Actions come only from user-approved rules.
- Refresh tokens and user API keys are encrypted at rest (AES-256-GCM, key `ENCRYPTION_KEY` in env).
- Never store full email bodies; store metadata + snippet + extracted fields, expire after 30 days.
- Never log tokens, keys, or email bodies.

## Rule format (compiled automation)
```json
{
  "trigger": { "type": "new_email" },
  "conditions": { "all": [ /* condition */ ], "any": [ /* optional */ ] },
  "actions": [ /* action */ ]
}
```
Conditions:
- deterministic: `from_contains`, `from_domain`, `subject_contains`, `body_contains`,
  `has_attachment`, `has_label`, `to_contains`
- semantic: `{ "type": "semantic", "question": "Is this an interview invitation?" }`

Actions: `star`, `unstar`, `add_label {label}`, `archive`, `mark_read`,
`create_calendar_event`, `telegram_notify {template}`, `followup_reminder {days}`

Trust modes per automation: `suggest` (log only) · `approve` (ask first) · `auto`.

## Data model
users · google_accounts · automations · messages · action_log · approvals · telegram_links ·
followups · llm_settings · llm_cache (see `src/lib/db/schema.ts`).

## Milestones
M0 setup & sign-in → M1 Gmail sync → M2 compiler + engine → M3 dry-run, log & undo →
M4 calendar → M5 Telegram, approvals, briefing → M6 Pub/Sub push, deploy.
Progress is tracked in `docs/dashboard.html`.

## Conventions
- Small focused modules, named exports, no default exports except Next.js pages/layouts.
- Every lib module that has logic gets a Vitest test next to it (`*.test.ts`). External APIs are
  mocked in tests — tests must never hit the network.
- `npm run typecheck`, `npm run lint`, `npm test` must pass before a task is reported done.
- Do not commit secrets. `.env.local` is gitignored; keep `.env.example` up to date.

---

## v2 — Integrations & workflows

### Goal
Every app we include is a complete **integration**: a catalog of triggers and actions so users can
build most automations for that app in plain English. The compiler reads the catalogs, so adding an
integration teaches the AI what is possible. Contract: `src/lib/workflow/types.ts` (orchestrator-owned;
do not change shapes without coordinating).

### Concepts
- **Integration** — `{ id, title, description, connection, triggers[], actions[] }`, one folder each in
  `src/lib/integrations/<id>/`, registered in `src/lib/integrations/index.ts`.
- **Trigger** — something that starts a workflow (`gmail.new_email`, `ios.message_received`,
  `schedule.cron`). Declares `configSchema`, `outputFields`, `matches(config, event)` and
  `hydrate(event, ctx)` (fetches full data at run time, e.g. the email body — so bodies never sit in
  the job queue or DB).
- **Action / step** — `{ id: "s1", type: "sheets.append_row", input: {...}, when?: Condition[] }`.
  Declares `inputSchema`, `inputFields`, `outputFields`, `sideEffect`, `undoable`, `execute`, `undo`.
- **Built-in steps** (integration `core` / `ai`): `filter` (stop if conditions fail), `format`,
  `ai.extract` (fields you name → JSON), `ai.classify` (yes/no + label), `ai.summarize`.
- **Templates** — string inputs may contain `{{trigger.field}}` or `{{s1.field}}` referencing the trigger
  output or an EARLIER step's output. Fields marked `literalOnly` (URLs, recipients, chat ids) never
  accept templates — untrusted data must not choose where data is sent.

### Workflow JSON (stored in `automations.compiled_rule` with `version: 2`)
```json
{
  "version": 2,
  "trigger": { "type": "ios.message_received", "config": { "contains": ["debited"] } },
  "steps": [
    { "id": "s1", "type": "ai.extract", "input": { "fields": [
        { "name": "amount", "type": "number", "description": "amount debited" },
        { "name": "merchant", "type": "string", "description": "who was paid" },
        { "name": "category", "type": "string", "description": "Food, Travel, Shopping, Bills, Other" } ],
      "text": "{{trigger.text}}" } },
    { "id": "s2", "type": "filter", "input": { "all": [ { "left": "{{s1.amount}}", "op": "gt", "right": 0 } ] } },
    { "id": "s3", "type": "sheets.append_row", "input": { "sheet": "Expenses",
        "values": ["{{trigger.receivedAt}}", "{{s1.merchant}}", "{{s1.category}}", "{{s1.amount}}"] } },
    { "id": "s4", "type": "push.notify", "input": { "title": "Expense logged", "body": "₹{{s1.amount}} at {{s1.merchant}}" } }
  ]
}
```

### Execution
- Event sources (Gmail sync, iOS webhook, scheduler, feed poller) emit a `TriggerEvent`
  `{ userId, triggerType, eventId, ref, occurredAt }` → job `dispatch-event` finds enabled workflows
  whose trigger type matches and `matches(config, event)` → job `run-workflow` per (workflow, event).
- Runner: `hydrate` trigger → run steps in order, resolving templates; `filter` false or a step's
  `when` false → stop/skip. Each step's output is stored in the run context.
- Trust modes apply to **side-effect** steps: `suggest` = non-side-effect steps run for real,
  side-effect steps are logged as `suggested` (output = null); `approve` = run pauses before the
  first side-effect step (`workflow_runs.status = waiting_approval`) and resumes after approval;
  `auto` = runs everything.
- Idempotency key per side-effect step: `sha256(userId:automationId:eventId:stepId)`.
- LLM failures → throw → pg-boss retry (never treated as "condition false").
- Security: the LLM only (a) compiles the user's own English into a workflow, (b) runs inside
  `ai.*` steps that return data validated against a schema. Data never changes which steps run except
  through `filter`/`when` the user's workflow defines. Untrusted text is always delimited and framed
  as data.

### Integration roadmap (each ships with a coverage suite of 20–30 real requests that must compile)
1. Workflow engine + compiler v2 + `core`/`ai` steps; migrate v1 rules
2. Gmail (full) + Google Calendar (full)
3. PWA + Web Push (`push`), iPhone Shortcuts (`ios`: message received, app opened/closed,
   arrive/leave, time, focus, share sheet, NFC; actions via shortcut response: reminder, calendar,
   notification, open URL), `schedule`
4. Google Sheets + Drive (`drive.file` scope only) + Spending page
5. YouTube (RSS/Data API), Reddit/RSS feeds, Telegram bot
6. Webhook in/out

### Not possible (the compiler must say so clearly)
Sending email autonomously (drafts only), Instagram/WhatsApp-personal/X posting, DMs or feed
reading, reading other iOS apps' notifications, background iOS work without a Shortcuts trigger.
