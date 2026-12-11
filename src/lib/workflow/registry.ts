/**
 * Integration registry: a flat index of every trigger and action type.
 *
 * Duplicate types are a programming error (the compiler prompt would be
 * ambiguous), so registration throws instead of silently overwriting.
 */
import type {
  ActionDef,
  FieldSpec,
  Integration,
  TriggerDef,
  WorkflowStep,
} from "@/lib/workflow/types";

export type WorkflowRegistry = {
  getTrigger(type: string): TriggerDef;
  getAction(type: string): ActionDef;
  listIntegrations(): Integration[];
  /** Output fields for a step, using `dynamicOutputFields` when provided. */
  outputFieldsFor(step: WorkflowStep): FieldSpec[];
};

export function createRegistry(integrations: Integration[]): WorkflowRegistry {
  const triggers = new Map<string, TriggerDef>();
  const actions = new Map<string, ActionDef>();
  const integrationIds = new Set<string>();

  for (const integration of integrations) {
    if (integrationIds.has(integration.id)) {
      throw new Error(`Duplicate integration id "${integration.id}"`);
    }
    integrationIds.add(integration.id);

    for (const trigger of integration.triggers) {
      if (triggers.has(trigger.type)) {
        throw new Error(`Duplicate trigger type "${trigger.type}"`);
      }
      triggers.set(trigger.type, trigger);
    }

    for (const action of integration.actions) {
      if (actions.has(action.type)) {
        throw new Error(`Duplicate action type "${action.type}"`);
      }
      actions.set(action.type, action);
    }
  }

  const getAction = (type: string): ActionDef => {
    const action = actions.get(type);
    if (!action) throw new Error(`Unknown action type "${type}"`);
    return action;
  };

  return {
    getTrigger(type) {
      const trigger = triggers.get(type);
      if (!trigger) throw new Error(`Unknown trigger type "${type}"`);
      return trigger;
    },

    getAction,

    listIntegrations() {
      return [...integrations];
    },

    outputFieldsFor(step) {
      const action = getAction(step.type);
      if (action.dynamicOutputFields) {
        return action.dynamicOutputFields(step.input);
      }
      return action.outputFields;
    },
  };
}
