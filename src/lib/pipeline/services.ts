/**
 * Facade between the web UI and the backend pipeline. Owned by the orchestrator:
 * the UI calls ONLY these functions for approve/reject/undo; the pipeline worker
 * may change the implementation (e.g. add calendar/llm deps) but must keep these
 * exported names and signatures.
 */
import { google, type gmail_v1 } from "googleapis";

import {
  approveAction,
  createDrizzleActionStore,
  rejectAction,
  undoAction,
  type ActionStore,
} from "@/lib/actions";
import { getDb } from "@/lib/db";
import type { CompileResult, CompiledRule } from "@/lib/engine";
import { getGoogleClientForUser } from "@/lib/google/oauth";

export type UserServices = {
  gmail: gmail_v1.Gmail;
  store: ActionStore;
};

export async function getUserServices(userId: string): Promise<UserServices> {
  const auth = await getGoogleClientForUser(userId);
  return {
    gmail: google.gmail({ version: "v1", auth }),
    store: createDrizzleActionStore(getDb()),
  };
}

export async function approveForUser(userId: string, actionLogId: string) {
  const services = await getUserServices(userId);
  return approveAction(actionLogId, userId, services);
}

export async function rejectForUser(userId: string, actionLogId: string) {
  const services = await getUserServices(userId);
  return rejectAction(actionLogId, userId, services);
}

export async function undoForUser(userId: string, actionLogId: string) {
  const services = await getUserServices(userId);
  return undoAction(actionLogId, userId, services);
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
  void userId;
  void text;
  throw new Error("compileForUser: not implemented yet");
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
  /** Emails whose semantic check could not run (LLM quota/errors). */
  skipped: number;
};

/** Evaluate a rule against the user's most recent emails. Never executes actions. */
export async function dryRunForUser(
  userId: string,
  rule: CompiledRule,
  opts: { limit?: number } = {},
): Promise<DryRunResult> {
  void userId;
  void rule;
  void opts;
  throw new Error("dryRunForUser: not implemented yet");
}
