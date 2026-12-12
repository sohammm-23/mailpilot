"use client";

import { Fragment } from "react";

import { cn } from "cn";

import type {
  InputSegment,
  WorkflowDisplay,
} from "@/app/(dashboard)/automations/display";

import { IntegrationIcon } from "@/components/integrations/integration-icon";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

/**
 * The route line: workflows drawn as a transit map.
 *
 * Trigger = a filled station with the integration mark. Each step sits on the
 * line: AI and filter steps are hollow nodes, side-effect steps are solid
 * accent nodes. A filter gets a small branch tick because it can stop the run.
 * Ref chips read like platform tags, not pills.
 */

export type MiniRouteStep = {
  type: string;
  sideEffect?: boolean;
  title?: string;
};

function integrationOf(type: string): string {
  return type.split(".")[0] || type;
}

function isAiStep(type: string): boolean {
  return type.startsWith("ai.");
}

function isFilterStep(type: string): boolean {
  return type === "filter" || type.startsWith("filter.");
}

export function RefTag({
  children,
  title,
}: {
  children: React.ReactNode;
  title?: string;
}) {
  return (
    <span
      title={title}
      className="inline-flex max-w-full items-center gap-1 rounded-[3px] border border-hairline bg-surface px-1.5 py-0.5 align-baseline font-mono text-[10px] leading-none text-muted-foreground"
    >
      {children}
    </span>
  );
}

function Segment({ segment }: { segment: InputSegment }) {
  if (segment.type === "text") {
    return <span className="text-muted-foreground">{segment.value}</span>;
  }
  return <RefTag title={segment.raw}>{segment.label}</RefTag>;
}

function stepNodeClasses(type: string, sideEffect: boolean): string {
  if (sideEffect) return "border-signal bg-signal text-primary-foreground";
  if (isFilterStep(type)) return "border-pending/70 bg-background text-pending";
  if (isAiStep(type))
    return "border-foreground/30 bg-background text-muted-foreground";
  return "border-route bg-background text-muted-foreground";
}

function StationTooltip({
  step,
  children,
}: {
  step: WorkflowDisplay["steps"][number];
  children: React.ReactNode;
}) {
  const inputKeys = step.inputs.map((input) => input.key);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            tabIndex={0}
            aria-label={step.title}
            className="relative grid size-8 shrink-0 place-items-center rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/40"
          />
        }
      >
        <span className="station-node grid size-8 place-items-center">
          {children}
        </span>
      </TooltipTrigger>
      <TooltipContent side="right" className="max-w-80 bg-foreground">
        <span className="flex flex-col gap-0.5">
          <span className="font-medium">{step.title}</span>
          <span className="font-mono text-[10px] opacity-70">{step.type}</span>
          {step.summary ? <span>{step.summary}</span> : null}
          {inputKeys.length > 0 ? (
            <span className="font-mono text-[10px] opacity-70">
              {inputKeys.join(" · ")}
            </span>
          ) : null}
        </span>
      </TooltipContent>
    </Tooltip>
  );
}

export function RouteLine({
  display,
  animate = true,
  className,
}: {
  display: WorkflowDisplay;
  animate?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("relative", className)}>
      <svg
        aria-hidden
        className="pointer-events-none absolute bottom-6 left-0 top-4 h-[calc(100%-1.5rem)] w-8 overflow-visible"
        preserveAspectRatio="none"
      >
        <line
          x1="16"
          y1="0"
          x2="16"
          y2="100%"
          pathLength={1}
          stroke="var(--route)"
          strokeWidth="1"
          className={animate ? "route-rail" : undefined}
        />
      </svg>

      <div
        className="relative flex items-start gap-3 pb-5"
        style={{ animationDelay: "0ms" }}
      >
        <span className="station-pop grid size-8 shrink-0 place-items-center rounded-full border-2 border-signal bg-signal text-primary-foreground">
          <IntegrationIcon
            id={display.trigger.integrationId}
            className="size-3.5 text-primary-foreground"
          />
        </span>
        <div className="flex min-w-0 flex-col gap-1 pt-0.5">
          <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
            When
          </span>
          <p className="text-sm font-medium leading-snug">
            {display.trigger.title}
          </p>
          <p className="font-mono text-[11px] leading-snug text-muted-foreground">
            {display.trigger.integrationTitle} · {display.trigger.configSummary}
          </p>
          <span className="font-mono text-[10px] text-muted-foreground/70">
            {display.trigger.type}
          </span>
        </div>
      </div>

      <ol className="flex flex-col">
        {display.steps.map((step, index) => (
          <li
            key={step.id}
            className={cn(
              "group/station relative flex items-start gap-3",
              index < display.steps.length - 1 && "pb-5",
            )}
          >
            <span
              className="station-pop relative z-[1] grid w-8 shrink-0 justify-items-center"
              style={{ animationDelay: `${(index + 1) * 60}ms` }}
            >
              {isFilterStep(step.type) ? (
                <span
                  aria-hidden
                  className="absolute -left-2 top-1/2 h-px w-2.5 bg-pending"
                />
              ) : null}
              <StationTooltip step={step}>
                <span
                  className={cn(
                    "grid size-[18px] place-items-center rounded-full border-[1.5px]",
                    stepNodeClasses(step.type, step.sideEffect),
                  )}
                >
                  <IntegrationIcon
                    id={
                      isFilterStep(step.type)
                        ? "filter"
                        : integrationOf(step.type)
                    }
                    className={cn(
                      "size-2.5",
                      step.sideEffect ? "text-primary-foreground" : undefined,
                    )}
                  />
                </span>
              </StationTooltip>
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1.5 pb-1">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="font-mono text-[10px] text-muted-foreground">
                  {String(step.n).padStart(2, "0")}
                </span>
                <span className="text-sm font-medium leading-snug">
                  {step.title}
                </span>
                <span className="font-mono text-[10px] text-muted-foreground/70">
                  {step.type}
                </span>
              </div>
              {step.summary ? (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {step.summary}
                </p>
              ) : null}
              {step.inputs.length > 0 ? (
                <dl className="flex flex-col gap-1">
                  {step.inputs.map((input, inputIndex) => (
                    <div
                      key={`${input.key}-${inputIndex}`}
                      className="flex flex-wrap items-baseline gap-1.5 text-xs"
                    >
                      <dt className="font-mono text-[10px] text-muted-foreground/80">
                        {input.key}
                      </dt>
                      <dd className="flex flex-wrap items-center gap-1">
                        {input.segments.map((segment, segmentIndex) => (
                          <Segment
                            key={`${input.key}-${inputIndex}-${segmentIndex}`}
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

function MiniNode({
  type,
  sideEffect,
  title,
}: {
  type: string;
  sideEffect: boolean;
  title?: string;
}) {
  const filter = isFilterStep(type);
  return (
    <span
      className="group/station relative grid size-[18px] place-items-center"
      title={title ?? type}
    >
      {filter ? (
        <span
          aria-hidden
          className="absolute -bottom-1.5 left-1/2 h-1.5 w-px bg-pending"
        />
      ) : null}
      <span
        className={cn(
          "station-node grid size-full place-items-center rounded-full border-[1.5px]",
          stepNodeClasses(type, sideEffect),
        )}
      >
        <IntegrationIcon
          id={filter ? "filter" : integrationOf(type)}
          className={cn(
            "size-2",
            sideEffect ? "text-primary-foreground" : undefined,
          )}
        />
      </span>
    </span>
  );
}

/** Compact horizontal route for lists: trigger ● — ○ — ●. */
export function MiniRoute({
  triggerType,
  steps,
  className,
  live = false,
}: {
  triggerType: string;
  steps: MiniRouteStep[];
  className?: string;
  live?: boolean;
}) {
  return (
    <div
      className={cn("group/route relative flex items-center gap-0", className)}
      title={steps.map((step) => step.title ?? step.type).join(" → ")}
    >
      {live ? (
        <span
          aria-hidden
          className="route-train pointer-events-none absolute inset-x-4 top-1/2 h-px -translate-y-1/2 opacity-0 transition-opacity duration-150 group-hover/card:opacity-100 group-focus-within/card:opacity-100"
        >
          <span className="route-train-dot absolute top-1/2 size-1.5 -translate-y-1/2 rounded-full bg-signal" />
        </span>
      ) : null}
      <span className="group/station grid size-[22px] place-items-center rounded-full border-2 border-signal bg-signal text-primary-foreground">
        <span className="station-node grid size-full place-items-center rounded-full">
          <IntegrationIcon
            id={integrationOf(triggerType) || "core"}
            className="size-2.5 text-primary-foreground"
          />
        </span>
      </span>
      {steps.map((step, index) => {
        const sideEffect = step.sideEffect === true;
        return (
          <Fragment key={`${step.type}-${index}`}>
            <span
              className={cn(
                "h-px w-4 bg-route",
                index === 0 && "route-draw-x",
              )}
            />
            <MiniNode
              type={step.type}
              sideEffect={sideEffect}
              title={step.title}
            />
          </Fragment>
        );
      })}
    </div>
  );
}
