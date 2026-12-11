import {
  formatDateTime,
  formatRelativeTime,
} from "@/app/(dashboard)/_lib/format";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";

import type { WorkflowRunView } from "./run-display";
import { RunStatusBadge, StepStatusBadge } from "./run-status-badge";

const MODE_LABEL = {
  suggest: "Suggest",
  approve: "Ask first",
  auto: "Auto",
} as const;

export function RunsList({ runs }: { runs: WorkflowRunView[] }) {
  if (runs.length === 0) {
    return (
      <Card>
        <CardContent>
          <div className="flex flex-col items-center gap-1 py-12 text-center">
            <p className="text-sm font-medium">No workflow runs yet</p>
            <p className="max-w-sm text-sm text-muted-foreground">
              When an automation matches an event, each run appears here with its
              steps, summaries and any errors.
            </p>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {runs.map((run) => (
        <Card key={run.id}>
          <CardHeader>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex min-w-0 flex-col gap-1">
                <p className="truncate text-sm font-medium">
                  {run.automationName ?? (
                    <span className="text-muted-foreground">
                      Deleted automation
                    </span>
                  )}
                </p>
                <p className="text-xs text-muted-foreground">
                  {run.triggerTitle} · {MODE_LABEL[run.mode]}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline" className="text-muted-foreground">
                  {run.triggerType}
                </Badge>
                <RunStatusBadge status={run.status} />
              </div>
            </div>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <time
              dateTime={run.createdAt.toISOString()}
              title={formatDateTime(run.createdAt)}
              className="text-xs text-muted-foreground"
            >
              {formatRelativeTime(run.createdAt)}
            </time>

            {run.error ? (
              <p className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {run.error}
              </p>
            ) : null}

            {run.steps.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No step records for this run.
              </p>
            ) : (
              <details className="rounded-lg border border-border/70 bg-background">
                <summary className="flex min-h-11 cursor-pointer items-center px-3 text-sm font-medium select-none">
                  {run.steps.length} step
                  {run.steps.length === 1 ? "" : "s"}
                </summary>
                <ol className="flex flex-col divide-y divide-border/70 border-t border-border/70">
                  {run.steps.map((step, index) => (
                    <li
                      key={`${step.stepId}-${index}`}
                      className="flex flex-col gap-1 px-3 py-2.5"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs text-muted-foreground">
                          {index + 1}.
                        </span>
                        <span className="text-sm font-medium">
                          {step.title}
                        </span>
                        <StepStatusBadge status={step.status} />
                      </div>
                      {step.summary ? (
                        <p className="text-xs text-muted-foreground">
                          {step.summary}
                        </p>
                      ) : null}
                      {step.error ? (
                        <p className="text-xs text-destructive">{step.error}</p>
                      ) : null}
                    </li>
                  ))}
                </ol>
              </details>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
