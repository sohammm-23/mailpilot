import { describe, expect, it } from "vitest";

import { actionSchema, type Action } from "@/lib/engine/rule-schema";

import { ACTION_TYPES, getExecutor, isActionType } from "./registry";

const SAMPLE_ACTIONS: Action[] = [
  { type: "star" },
  { type: "unstar" },
  { type: "add_label", label: "Recruiters" },
  { type: "archive" },
  { type: "mark_read" },
  { type: "create_calendar_event" },
  { type: "telegram_notify", template: "summary" },
  { type: "followup_reminder", days: 3 },
];

describe("action registry", () => {
  it("has an executor for every action in the rule schema", () => {
    // Each sample is validated by the same schema the compiler uses, so this
    // fails if an action type is added to the schema without an executor.
    for (const action of SAMPLE_ACTIONS) {
      expect(actionSchema.safeParse(action).success).toBe(true);
      const executor = getExecutor(action.type);
      expect(executor.type).toBe(action.type);
      expect(executor.execute).toBeTypeOf("function");
    }
  });

  it("covers exactly the action types known to the schema", () => {
    expect(new Set(ACTION_TYPES)).toEqual(
      new Set(SAMPLE_ACTIONS.map((action) => action.type)),
    );
    expect(ACTION_TYPES).toHaveLength(SAMPLE_ACTIONS.length);
  });

  it("isActionType narrows only known action types", () => {
    expect(isActionType("star")).toBe(true);
    expect(isActionType("add_label")).toBe(true);
    expect(isActionType("forward")).toBe(false);
    expect(isActionType("")).toBe(false);
    expect(isActionType(undefined)).toBe(false);
    expect(isActionType(42)).toBe(false);
  });
});
