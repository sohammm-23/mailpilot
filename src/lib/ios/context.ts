/**
 * Wrap the normal `StepContext` factory for a webhook-driven iOS run.
 *
 * `src/lib/workflow/context.ts` (owned by the orchestrator) does not know about
 * the `ios` connection yet. Rather than editing it from this worker, the iOS
 * webhook injects this decorator: everything is delegated to the base context
 * except `get("ios")`, which resolves to the per-run command collector.
 *
 * Consequence: an `ios.*` action running in any other path (a Gmail-triggered
 * workflow, the worker, a dry run) gets the base context's clear "connection is
 * not available" error, and the action turns it into a user-facing message.
 *
 * Wanted change in `src/lib/workflow/context.ts`: accept an optional
 * `getIos?(userId): Promise<IosCommandCollector>` dependency and resolve the
 * `"ios"` connection there, so callers no longer need this decorator.
 */
import type { StepContextFactory } from "@/lib/workflow/context";
import type { ConnectionKind, StepContext } from "@/lib/workflow/types";

import type { IosCommandCollector } from "./commands";

export function createIosAwareContextFactory(
  base: StepContextFactory,
  collector: IosCommandCollector,
): StepContextFactory {
  return function createIosAwareContext(params): StepContext {
    const context = base(params);

    return {
      ...context,
      get<T = unknown>(connection: ConnectionKind): Promise<T> {
        if (connection === "ios") {
          return Promise.resolve(collector as T);
        }
        return context.get<T>(connection);
      },
    };
  };
}
