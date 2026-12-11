/**
 * Build the per-run `StepContext` used by the v2 workflow runner.
 *
 * Everything expensive is lazy and memoized **per run**: a workflow that never
 * calls the LLM never resolves a provider, and a run that touches Gmail and
 * Calendar twice reuses one authenticated client pair.
 *
 * Tests inject `getProvider` / `createGoogleServices` so no network or database
 * is required.
 */
import {
  createGoogleServices,
  type GoogleServices,
} from "@/lib/integrations/google-services";
import { getProviderForUser } from "@/lib/llm/router";
import type { LLMProvider } from "@/lib/llm/types";
import {
  createPushService,
  type PushService,
} from "@/lib/push/service";
import type { ConnectionKind, StepContext } from "@/lib/workflow/types";

export type StepContextParams = {
  userId: string;
  automationId: string | null;
  eventId: string;
  dryRun: boolean;
};

export type StepContextFactoryDeps = {
  /** Defaults to `getProviderForUser`. */
  getProvider?(userId: string): Promise<LLMProvider>;
  /** Defaults to `createGoogleServices`. */
  createGoogleServices?(userId: string): Promise<GoogleServices>;
  /** Defaults to `createPushService`. */
  createPushService?(userId: string): PushService;
  /** Defaults to `() => new Date()`. */
  now?(): Date;
};

export type StepContextFactory = (
  params: StepContextParams,
) => StepContext;

/**
 * Create a factory. The memoized promises live inside each call to the returned
 * function, so two runs for the same user never share cached clients or an LLM
 * provider.
 */
export function createStepContextFactory(
  deps: StepContextFactoryDeps = {},
): StepContextFactory {
  const resolveProvider = deps.getProvider ?? getProviderForUser;
  const resolveGoogle = deps.createGoogleServices ?? createGoogleServices;
  const resolvePush = deps.createPushService ?? createPushService;
  const now = deps.now ?? (() => new Date());

  return function createStepContext(params: StepContextParams): StepContext {
    let llmPromise: Promise<LLMProvider> | null = null;
    let googlePromise: Promise<GoogleServices> | null = null;
    let pushPromise: Promise<PushService> | null = null;

    return {
      userId: params.userId,
      automationId: params.automationId,
      eventId: params.eventId,
      dryRun: params.dryRun,

      getLlm() {
        llmPromise ??= resolveProvider(params.userId);
        return llmPromise;
      },

      async get<T = unknown>(connection: ConnectionKind): Promise<T> {
        if (connection === "google") {
          googlePromise ??= resolveGoogle(params.userId);
          return (await googlePromise) as T;
        }
        if (connection === "push") {
          pushPromise ??= Promise.resolve(resolvePush(params.userId));
          return (await pushPromise) as T;
        }
        throw new Error(
          `The "${connection}" connection is not available yet. Connect it in Settings to use this automation.`,
        );
      },

      now,
    };
  };
}
