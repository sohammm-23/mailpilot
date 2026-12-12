import {
  formatDateTime,
  formatRelativeTime,
} from "@/app/(dashboard)/_lib/format";
import { IntegrationIcon } from "@/components/integrations/integration-icon";
import type { StepRunStatus } from "@/lib/workflow/types";

import type { WorkflowRunView } from "./run-display";
import { RunStatusBadge, StepStatusBadge } from "./run-status-badge";

const MODE_LABEL = {
  suggest: "Suggest",
  approve: "Ask first",
  auto: "Auto",
} as const;

const NODE_CLASS: Record<StepRunStatus, string> = {
  done: "border-done bg-done text-[#fffdf8]",
  suggested: "border-suggested/70 bg-background text-suggested",
  waiting_approval: "border-pending bg-background text-pending",
  skipped: "border-route bg-background text-muted-foreground",
  stopped: "border-route bg-background text-muted-foreground",
  failed: "border-failed bg-failed text-[#fffdf8]",
};

function isSideEffect(type: string): boolean {
  return !type.startsWith("ai.") && type !== "filter";
}

function StepRoute({ run }: { run: WorkflowRunView }) {
  return (
    <div className="relative pl-9">
      <span
        aria-hidden
        className="absolute bottom-4 left-[16px] top-4 w-px bg-hairline"
      />
      <div className="relative flex items-start gap-3 pb-4">
        <span className="absolute left-0 grid size-8 place-items-center rounded-full border border-signal bg-signal text-primary-foreground">
          <IntegrationIcon
            id={run.triggerType.split(".")[0] ?? "core"}
            className="size-3.5 text-primary-foreground"
          />
        </span>
        <div className="flex min-w-0 flex-col gap-0.5 pt-0.5">
          <span className="text-sm font-medium">{run.triggerTitle}</span>
          <span className="font-mono text-[10px] text-muted-foreground">
            {run.triggerType}
          </span>
        </div>
      </div>

      <ol className="flex flex-col">
        {run.steps.map((step, index) => (
          <li
            key={`${step.stepId}-${index}`}
            className="relative flex items-start gap-3 pb-3 last:pb-0"
          >
            <span className="absolute left-[7px] top-2 z-[1] grid size-[18px] place-items-center">
              <span
                className={`grid size-[18px] place-items-center rounded-full border-[1.5px] ${
                  NODE_CLASS[step.status]
                } ${
                  step.status === "done" && isSideEffect(step.type)
                    ? "pulse-once"
                    : ""
                }`}
              >
                <span className="size-1.5 rounded-full bg-current" />
              </span>
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1 pl-7">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="font-mono text-[10px] text-muted-foreground">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <span className="text-sm font-medium">{step.title}</span>
                <StepStatusBadge status={step.status} />
                <span className="font-mono text-[10px] text-muted-foreground/70">
                  {step.type}
                </span>
              </div>
              {step.summary ? (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {step.summary}
                </p>
              ) : null}
              {step.error ? (
                <p className="text-xs text-failed">{step.error}</p>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

function RunItem({ run }: { run: WorkflowRunView }) {
  return (
    <article className="border-b border-hairline py-5 first:pt-0 last:border-b-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-sm font-medium">
            {run.automationName ?? (
              <span className="text-muted-foreground">Deleted automation</span>
            )}
          </p>
          <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">
            {run.triggerTitle} · {MODE_LABEL[run.mode]}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <RunStatusBadge status={run.status} />
          <time
            dateTime={run.createdAt.toISOString()}
            title={formatDateTime(run.createdAt)}
            className="font-mono text-[10px] text-muted-foreground"
          >
            {formatRelativeTime(run.createdAt)}
          </time>
        </div>
      </div>

      {run.error ? (
        <p className="mt-3 border-l-2 border-failed pl-3 text-xs text-failed">
          {run.error}
        </p>
      ) : null}

      {run.steps.length === 0 ? (
        <p className="mt-3 text-xs text-muted-foreground">
          This run has no step records.
        </p>
      ) : (
        <details className="group mt-3">
          <summary className="flex min-h-11 w-fit cursor-pointer sm:min-h-8 list-none items-center gap-2 font-mono text-[11px] text-muted-foreground select-none hover:text-foreground">
            <span className="transition-transform duration-150 group-open:rotate-90">
              ›
            </span>
            {run.steps.length} step{run.steps.length === 1 ? "" : "s"}
          </summary>
          <div className="mt-3 border-t border-hairline pt-4">
            <StepRoute run={run} />
          </div>
        </details>
      )}
    </article>
  );
}

export function RunsList({ runs }: { runs: WorkflowRunView[] }) {
  if (runs.length === 0) {
    return (
      <p className="max-w-xl text-sm text-muted-foreground">
        No workflow runs yet. When an automation matches an event, each run
        appears here with its steps and any errors.
      </p>
    );
  }

  return (
    <div className="flex flex-col">
      {runs.map((run) => (
        <RunItem key={run.id} run={run} />
      ))}
    </div>
  );
}
