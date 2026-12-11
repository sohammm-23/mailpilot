/**
 * Facade between the web UI and the backend pipeline. Owned by the orchestrator:
 * the UI calls ONLY these functions for approve/reject/undo; the pipeline worker
 * may change the implementation (e.g. add calendar/llm deps) but must keep these
 * exported names and signatures.
 */
import { google, type calendar_v3, type gmail_v1 } from "googleapis";

import {
  approveAction,
  createDrizzleActionStore,
  describeAction,
  rejectAction,
  undoAction,
  type ActionStore,
} from "@/lib/actions";
import { getDb } from "@/lib/db";
import type { EmailFacts } from "@/lib/email/types";
import {
  compileAutomation,
  evaluateRules,
  type CompileResult,
  type CompiledRule,
} from "@/lib/engine";
import { getMessage, listRecentMessageIds } from "@/lib/google/gmail";
import { getGoogleClientForUser } from "@/lib/google/oauth";
import {
  LLMProviderError,
  LLMRateLimitError,
  type LLMProvider,
} from "@/lib/llm";
import { getProviderForUser } from "@/lib/llm/router";

import { fetchLabelIndex, withLabelNames } from "./labels";
import {
  createCachedSemanticAnswerer,
  type AnswerCache,
} from "./semantic";

export type UserServices = {
  gmail: gmail_v1.Gmail;
  calendar: calendar_v3.Calendar;
  store: ActionStore;
  /**
   * Resolves the user's LLM provider on demand: reject/undo (and approve of a
   * non-LLM action) keep working even when no provider key is configured.
   * Repeated calls resolve the same provider.
   */
  getLlm: () => Promise<LLMProvider>;
};

export async function getUserServices(userId: string): Promise<UserServices> {
  const auth = await getGoogleClientForUser(userId);
  let llm: Promise<LLMProvider> | null = null;

  return {
    gmail: google.gmail({ version: "v1", auth }),
    calendar: google.calendar({ version: "v3", auth }),
    store: createDrizzleActionStore(getDb()),
    getLlm: () => {
      llm ??= getProviderForUser(userId);
      return llm;
    },
  };
}

export async function approveForUser(userId: string, actionLogId: string) {
  const services = await getUserServices(userId);
  return approveAction(actionLogId, userId, {
    store: services.store,
    gmail: services.gmail,
    calendar: services.calendar,
    // Resolved lazily, only for actions that actually need it.
    resolveLlm: services.getLlm,
  });
}

export async function rejectForUser(userId: string, actionLogId: string) {
  const services = await getUserServices(userId);
  return rejectAction(actionLogId, userId, {
    store: services.store,
    gmail: services.gmail,
  });
}

export async function undoForUser(userId: string, actionLogId: string) {
  const services = await getUserServices(userId);
  return undoAction(actionLogId, userId, {
    store: services.store,
    gmail: services.gmail,
    calendar: services.calendar,
  });
}

// ---------------------------------------------------------------------------
// Compile + dry run (implemented by the pipeline worker; signatures are fixed)
// ---------------------------------------------------------------------------

export type CompileForUserResult = CompileResult & { name?: string };

/** English → validated rule, using the user's LLM provider (or the free pool). */
export async function compileForUser(
  userId: string,
  text: string,
): Promise<CompileForUserResult> {
  return compileAutomation(text, await getProviderForUser(userId));
}

export type DryRunMatch = {
  gmailId: string;
  from: string;
  subject: string;
  receivedAt: string; // ISO
  reasons: string[];
  actions: string[]; // human-readable, e.g. "star the email"
};

export type DryRunResult = {
  scanned: number;
  matches: DryRunMatch[];
  /** Emails that could not be evaluated (fetch or LLM quota/errors). */
  skipped: number;
};

export const DRY_RUN_DEFAULT_LIMIT = 25;
export const DRY_RUN_MAX_LIMIT = 100;

function clampLimit(limit: number | undefined): number {
  if (!Number.isFinite(limit)) return DRY_RUN_DEFAULT_LIMIT;
  const whole = Math.trunc(limit as number);
  return Math.min(Math.max(whole, 1), DRY_RUN_MAX_LIMIT);
}

function isLlmError(error: unknown): boolean {
  return (
    error instanceof LLMRateLimitError || error instanceof LLMProviderError
  );
}

export type DryRunDeps = {
  gmail: gmail_v1.Gmail;
  llm: LLMProvider;
  limit: number;
  /** Optional cache adapter (tests pass a pass-through; production uses llm_cache). */
  cache?: AnswerCache;
};

/**
 * Core dry run over an already-built Gmail client + LLM provider. Exported so
 * it can be tested without a database or network; `dryRunForUser` wires it up.
 */
export async function runDryRun(
  userId: string,
  rule: CompiledRule,
  deps: DryRunDeps,
): Promise<DryRunResult> {
  const limit = clampLimit(deps.limit);
  const messageIds = await listRecentMessageIds(deps.gmail, limit);
  const labelIndex = await fetchLabelIndex(deps.gmail);
  const answer = createCachedSemanticAnswerer(userId, deps.llm, deps.cache);

  const matches: DryRunMatch[] = [];
  let skipped = 0;

  // Sequential on purpose: free-tier LLM quotas are per minute.
  for (const gmailId of messageIds) {
    let email: EmailFacts;
    try {
      email = await getMessage(deps.gmail, gmailId);
    } catch {
      skipped += 1;
      continue;
    }

    try {
      const [evaluation] = await evaluateRules(
        [{ id: "dry-run", rule }],
        withLabelNames(email, labelIndex),
        answer,
      );
      if (!evaluation?.matched) continue;

      matches.push({
        gmailId: email.gmailId || gmailId,
        from: email.from || email.fromAddress,
        subject: email.subject,
        receivedAt: email.receivedAt.toISOString(),
        reasons: evaluation.reasons,
        // Dry runs describe actions; they never execute them.
        actions: rule.actions.map(describeAction),
      });
    } catch (error) {
      // A semantic check that could not run must not abort the whole dry run.
      if (isLlmError(error)) {
        skipped += 1;
        continue;
      }
      throw error;
    }
  }

  return { scanned: messageIds.length, matches, skipped };
}

/** Evaluate a rule against the user's most recent emails. Never executes actions. */
export async function dryRunForUser(
  userId: string,
  rule: CompiledRule,
  opts: { limit?: number } = {},
): Promise<DryRunResult> {
  const services = await getUserServices(userId);
  const llm = await services.getLlm();
  return runDryRun(userId, rule, {
    gmail: services.gmail,
    llm,
    limit: opts.limit ?? DRY_RUN_DEFAULT_LIMIT,
  });
}
