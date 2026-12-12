/**
 * Workflow + integration CONTRACT (v2). Owned by the orchestrator.
 * Workers implement against these types; do not change shapes without coordinating.
 * See docs/PLAN.md "v2 — Integrations & workflows".
 */
import type { ZodType } from "zod";

import type { LLMProvider } from "@/lib/llm/types";

// ---------------------------------------------------------------------------
// JSON helpers
// ---------------------------------------------------------------------------

export type Json =
  | string
  | number
  | boolean
  | null
  | Json[]
  | { [key: string]: Json };

export type JsonObject = { [key: string]: Json };

// ---------------------------------------------------------------------------
// Field specs — human/LLM-readable description of inputs & outputs.
// The compiler renders these into the catalog prompt; the validator uses them
// to check template references.
// ---------------------------------------------------------------------------

export type FieldType =
  | "string"
  | "number"
  | "boolean"
  | "date" // YYYY-MM-DD
  | "datetime" // ISO 8601
  | "email"
  | "url"
  | "string[]"
  | "object"
  | "object[]";

export type FieldSpec = {
  name: string;
  type: FieldType;
  description: string;
  required?: boolean;
  enum?: string[];
  /**
   * Input fields only: value must be a literal written by the user, never a
   * `{{template}}`. Use for URLs, recipients, chat ids, file/folder targets —
   * untrusted data must not decide where data is sent.
   */
  literalOnly?: boolean;
  /**
   * Input fields with `literalOnly` only: exact templates that are still
   * allowed, e.g. ["{{trigger.sender}}"] for "reply to whoever texted". The
   * whole value must equal one of these — no other templates, no mixing.
   */
  allowedTemplates?: string[];
  /** Output fields only: may contain untrusted third-party text (email body, SMS). */
  untrusted?: boolean;
};

// ---------------------------------------------------------------------------
// Connections — what a user must have connected for an integration to work.
// ---------------------------------------------------------------------------

export type ConnectionKind =
  | "none" // built-ins: core, ai, schedule
  | "google" // gmail, calendar, sheets, drive (Better Auth Google account)
  | "push" // web push subscription
  | "ios" // iPhone Shortcuts webhook token
  | "telegram";

// ---------------------------------------------------------------------------
// Runtime context passed to triggers and steps.
// ---------------------------------------------------------------------------

export type RunMode = "suggest" | "approve" | "auto";

export interface StepContext {
  userId: string;
  automationId: string | null;
  /** Stable id of the triggering event (dedupe + idempotency). */
  eventId: string;
  /**
   * Type of the workflow's trigger, e.g. `gmail.new_email`. Set by the runner
   * while executing a step so side effects can reason about their trigger
   * without re-reading storage (used by the Gmail loop guard).
   */
  triggerType?: string;
  /**
   * Id of the `action_log` row for this side-effect step. Set by the runner
   * before `execute`; scheduled work (e.g. a delayed Gmail send) stores it so a
   * later job can re-check that the action was not undone.
   */
  actionLogId?: string;
  /** Lazily resolved LLM provider for the user (BYOK or free pool). */
  getLlm(): Promise<LLMProvider>;
  /**
   * Lazily resolved, cached per run, authenticated clients/services keyed by
   * connection, e.g. `await ctx.get("google")`. Integrations define and narrow
   * their own service types.
   */
  get<T = unknown>(connection: ConnectionKind): Promise<T>;
  now(): Date;
  /** True during dry runs: side-effect steps must NOT be executed. */
  dryRun: boolean;
}

// ---------------------------------------------------------------------------
// Triggers
// ---------------------------------------------------------------------------

/** Minimal event emitted by a source. Must NOT carry sensitive bodies when avoidable. */
export type TriggerEvent = {
  userId: string;
  /** e.g. "gmail.new_email" */
  triggerType: string;
  /** Unique per (userId, triggerType) occurrence, e.g. the Gmail message id. */
  eventId: string;
  /** Small reference payload used by `hydrate` (e.g. { gmailId }); SMS text is allowed here. */
  ref: JsonObject;
  occurredAt: string; // ISO
};

export interface TriggerDef<Config = JsonObject, Output = JsonObject> {
  /** "<integration>.<name>", e.g. "gmail.new_email" */
  type: string;
  title: string;
  /** One or two sentences the LLM sees in the catalog. */
  description: string;
  configSchema: ZodType<Config>;
  configFields: FieldSpec[];
  outputFields: FieldSpec[];
  /** Example English phrases that should map to this trigger (catalog + tests). */
  examples?: string[];
  /** Cheap pre-check before hydrating (e.g. sender filter from config). Default: true. */
  matches?(config: Config, event: TriggerEvent): boolean;
  /** Load the full output at run time (may call external APIs). */
  hydrate(event: TriggerEvent, ctx: StepContext): Promise<Output>;
  /**
   * Optional: most recent sample events for dry runs ("test on my last 25 emails").
   * Returns events newest first.
   */
  sample?(ctx: StepContext, limit: number): Promise<TriggerEvent[]>;
}

// ---------------------------------------------------------------------------
// Actions (steps)
// ---------------------------------------------------------------------------

export type StepResult<Output = JsonObject> = {
  output: Output;
  /** Human-readable, e.g. `added "Expenses" row: Swiggy ₹349`. */
  summary: string;
  /** Persisted; required when the action is undoable and changed something. */
  undoPayload?: JsonObject | null;
};

export interface ActionDef<Input = JsonObject, Output = JsonObject> {
  /** "<integration>.<name>" or built-in "filter" | "format" | "ai.extract" ... */
  type: string;
  title: string;
  description: string;
  inputSchema: ZodType<Input>;
  inputFields: FieldSpec[];
  outputFields: FieldSpec[];
  /** Changes something outside mailpilot (Gmail, Calendar, Sheets, push...). */
  sideEffect: boolean;
  undoable: boolean;
  examples?: string[];
  /**
   * Optional: sanitised `action_log.params` for this step. Use it for actions
   * whose input contains sensitive data (message bodies, subjects, tokens) so
   * only metadata is persisted. Defaults to the resolved input.
   */
  logParams?(input: Input): JsonObject;
  /**
   * Some steps have dynamic outputs (ai.extract outputs the fields the user
   * asked for). Return the output fields for a given (literal) input.
   */
  dynamicOutputFields?(input: Input): FieldSpec[];
  execute(input: Input, ctx: StepContext): Promise<StepResult<Output>>;
  undo?(undoPayload: JsonObject, ctx: StepContext): Promise<void>;
}

// ---------------------------------------------------------------------------
// Integrations
// ---------------------------------------------------------------------------

export interface Integration {
  /** "gmail", "calendar", "ios", "core", "ai" ... */
  id: string;
  title: string;
  description: string;
  connection: ConnectionKind;
  triggers: TriggerDef[];
  actions: ActionDef[];
  /** Things users may ask for that this app cannot do (compiler explains these). */
  limitations?: string[];
}

// ---------------------------------------------------------------------------
// Workflow document (stored in automations.compiled_rule, version 2)
// ---------------------------------------------------------------------------

export type ConditionOp =
  | "eq"
  | "neq"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "contains"
  | "not_contains"
  | "starts_with"
  | "ends_with"
  | "matches_domain"
  | "exists"
  | "not_exists"
  | "is_true"
  | "is_false"
  | "in";

export type Condition = {
  /** Usually a template, e.g. "{{s1.amount}}" or "{{trigger.fromAddress}}" */
  left: string;
  op: ConditionOp;
  right?: string | number | boolean | Array<string | number>;
};

export type WorkflowStep = {
  /** "s1", "s2", ... unique within the workflow; referenced as {{s1.field}} */
  id: string;
  type: string;
  input: JsonObject;
  /** Optional guard: skip this step (not the workflow) if any condition fails. */
  when?: Condition[];
};

export type Workflow = {
  version: 2;
  trigger: { type: string; config: JsonObject };
  steps: WorkflowStep[];
};

// ---------------------------------------------------------------------------
// Run results
// ---------------------------------------------------------------------------

export type StepRunStatus =
  | "done"
  | "skipped" // `when` false
  | "stopped" // filter false → workflow ended here
  | "suggested" // side-effect in suggest mode / dry run
  | "waiting_approval"
  | "failed";

export type StepRunRecord = {
  stepId: string;
  type: string;
  status: StepRunStatus;
  summary: string;
  output: JsonObject | null;
  error?: string;
  actionLogId?: string;
};

export type WorkflowRunStatus =
  | "completed"
  | "stopped" // filter ended it — normal, not an error
  | "waiting_approval"
  | "failed";

export type WorkflowRunResult = {
  status: WorkflowRunStatus;
  steps: StepRunRecord[];
};
