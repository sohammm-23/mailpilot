import { Badge } from "@/components/ui/badge";
import { IntegrationIcon } from "@/components/integrations/integration-icon";
import type {
  InputSegment,
  WorkflowDisplay,
} from "@/app/(dashboard)/automations/display";

function Segment({ segment }: { segment: InputSegment }) {
  if (segment.type === "text") {
    return <span>{segment.value}</span>;
  }
  return (
    <span
      className="inline-flex items-center rounded-full bg-primary/10 px-1.5 py-0.5 font-mono text-[0.65rem] leading-none text-primary"
      title={segment.raw}
    >
      {segment.label}
    </span>
  );
}

function stepBadge(step: WorkflowDisplay["steps"][number]) {
  if (step.sideEffect) {
    return (
      <Badge
        variant="outline"
        className="bg-amber-500/10 text-amber-700 dark:text-amber-300"
      >
        does something
      </Badge>
    );
  }
  if (step.type.startsWith("ai.")) {
    return (
      <Badge
        variant="outline"
        className="bg-violet-500/10 text-violet-700 dark:text-violet-300"
      >
        AI step
      </Badge>
    );
  }
  if (step.type === "filter") {
    return <Badge variant="outline">filter</Badge>;
  }
  return (
    <Badge variant="outline" className="text-muted-foreground">
      inside mailpilot
    </Badge>
  );
}

/**
 * The visual "when → steps" preview shown after compiling. Rendered on the
 * server (or inside the client form) from plain data; never receives registry
 * functions.
 */
export function WorkflowStepList({ display }: { display: WorkflowDisplay }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start gap-3 rounded-xl border border-primary/25 bg-primary/5 p-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10">
          <IntegrationIcon
            id={display.trigger.integrationId}
            className="size-4 text-primary"
          />
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-[0.65rem] font-medium uppercase tracking-wide text-muted-foreground">
            When
          </span>
          <p className="text-sm font-medium text-balance">
            {display.trigger.title}
          </p>
          <p className="text-xs text-muted-foreground">
            {display.trigger.integrationTitle} · {display.trigger.configSummary}
          </p>
        </div>
      </div>

      <ol className="flex flex-col gap-2">
        {display.steps.map((step) => (
          <li key={step.id} className="flex items-start gap-3">
            <span className="mt-2 grid size-6 shrink-0 place-items-center rounded-full bg-muted text-xs font-medium text-muted-foreground">
              {step.n}
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1.5 rounded-xl border border-border/70 bg-background p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium">{step.title}</span>
                {stepBadge(step)}
              </div>
              {step.summary ? (
                <p className="text-xs text-muted-foreground">{step.summary}</p>
              ) : null}
              {step.inputs.length > 0 ? (
                <dl className="flex flex-col gap-1">
                  {step.inputs.map((input, index) => (
                    <div
                      key={`${input.key}-${index}`}
                      className="flex flex-wrap items-baseline gap-1 text-xs"
                    >
                      <dt className="font-medium text-foreground/70">
                        {input.key}
                      </dt>
                      <dd className="flex flex-wrap items-center gap-1 text-muted-foreground">
                        {input.segments.map((segment, segmentIndex) => (
                          <Segment
                            key={`${input.key}-${index}-${segmentIndex}`}
                            segment={segment}
                          />
                        ))}
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
