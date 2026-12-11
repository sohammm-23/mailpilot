import type { WorkflowRunEntry, WorkflowRunStatus } from "@/lib/queries/runs";
import type { WorkflowRegistry } from "@/lib/workflow/registry";
import type { StepRunRecord, StepRunStatus } from "@/lib/workflow/types";

/**
 * Presentation helpers for the Activity → Runs tab.
 *
 * Summaries and errors are truncated and step outputs are never included, so
 * untrusted email text cannot be rendered wholesale in the UI.
 */

export const RUN_TEXT_LIMIT = 200;

export function truncateForDisplay(
  value: string,
  max = RUN_TEXT_LIMIT,
): string {
  const clean = value.trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

function humanizeType(type: string): string {
  return (
    type
      .split(".")
      .pop()
      ?.replace(/[_-]+/g, " ")
      .trim() || type
  );
}

export function actionTitle(type: string, registry: WorkflowRegistry): string {
  try {
    return registry.getAction(type).title;
  } catch {
    return humanizeType(type);
  }
}

export function triggerTitle(
  type: string,
  registry: WorkflowRegistry,
): string {
  try {
    return registry.getTrigger(type).title;
  } catch {
    return humanizeType(type);
  }
}

export type RunStepView = {
  stepId: string;
  type: string;
  title: string;
  status: StepRunStatus;
  summary: string;
  /** Truncated; null when the step did not fail. */
  error: string | null;
};

export function toRunStepViews(
  steps: StepRunRecord[],
  registry: WorkflowRegistry,
): RunStepView[] {
  return steps.map((step) => ({
    stepId: step.stepId,
    type: step.type,
    title: actionTitle(step.type, registry),
    status: step.status,
    summary: truncateForDisplay(step.summary),
    error: step.error ? truncateForDisplay(step.error) : null,
  }));
}

export type WorkflowRunView = {
  id: string;
  automationName: string | null;
  triggerType: string;
  triggerTitle: string;
  status: WorkflowRunStatus;
  mode: WorkflowRunEntry["mode"];
  error: string | null;
  createdAt: Date;
  steps: RunStepView[];
};

export function toWorkflowRunView(
  run: WorkflowRunEntry,
  registry: WorkflowRegistry,
): WorkflowRunView {
  return {
    id: run.id,
    automationName: run.automationName,
    triggerType: run.triggerType,
    triggerTitle: triggerTitle(run.triggerType, registry),
    status: run.status,
    mode: run.mode,
    error: run.error ? truncateForDisplay(run.error) : null,
    createdAt: run.createdAt,
    steps: toRunStepViews(run.steps, registry),
  };
}
