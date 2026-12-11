/**
 * Trigger-config preconditions.
 *
 * A trigger's `matches()` is only a cheap pre-check; for `gmail.new_email` the
 * meaningful filters (`from`, `subjectContains`, `label`, `hasAttachment`) can
 * only be evaluated after the message is hydrated. Rather than teaching the
 * runner about Gmail, we prepend an implicit `filter` step to the workflow
 * document at run time. It stops the workflow exactly like a user-authored
 * filter, and because it is deterministic (derived from `trigger.config`) it
 * produces the same result on a resumed run.
 *
 * `prepareWorkflowForRun` is idempotent: parsing a stored workflow and then
 * passing it through the runner does not add the step twice.
 */
import {
  configToFilterConditions,
  newEmailConfigSchema,
} from "@/lib/integrations/gmail/triggers";
import type {
  Condition,
  Json,
  JsonObject,
  Workflow,
} from "@/lib/workflow/types";

export const TRIGGER_FILTER_STEP_ID = "trigger_filter";

/** Conditions implied by the trigger configuration (empty when none apply). */
export function triggerPreconditions(workflow: Workflow): Condition[] {
  if (workflow.trigger.type !== "gmail.new_email") return [];

  const parsed = newEmailConfigSchema.safeParse(workflow.trigger.config);
  if (!parsed.success) return [];
  return configToFilterConditions(parsed.data);
}

/**
 * Return a workflow guaranteed to enforce its trigger config. When there are no
 * preconditions (or they were already injected) the original object is returned
 * unchanged.
 */
export function prepareWorkflowForRun(workflow: Workflow): Workflow {
  const conditions = triggerPreconditions(workflow);
  if (conditions.length === 0) return workflow;
  if (workflow.steps.some((step) => step.id === TRIGGER_FILTER_STEP_ID)) {
    return workflow;
  }

  return {
    ...workflow,
    steps: [
      {
        id: TRIGGER_FILTER_STEP_ID,
        type: "filter",
        input: { all: conditions as unknown as Json } as JsonObject,
      },
      ...workflow.steps,
    ],
  };
}
