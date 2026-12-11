# mailpilot — build spec (source of truth for all contributors)

Free web app: users write email automations in plain English ("star emails from recruiters about
interviews", "add meeting invites to my calendar"). Each is compiled to a structured rule, can be
dry-run on old mail, then runs on new mail. Every action is logged with a reason and can be undone.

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
  to **Groq** (`llama-3.1-8b-instant`). Keys come from server env (shared free pool).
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
