import { describe, expect, it } from "vitest";
import type { z } from "zod";

import type { FieldSpec } from "@/lib/workflow/types";

import { calendarIntegration } from "./index";

type ZodObjectLike = { shape: Record<string, z.ZodType> };

function isZodObject(schema: unknown): schema is ZodObjectLike {
  return (
    typeof schema === "object" &&
    schema !== null &&
    "shape" in schema &&
    typeof (schema as { shape?: unknown }).shape === "object"
  );
}

function expectFieldsInSync(schema: unknown, fields: FieldSpec[], label: string) {
  expect(isZodObject(schema), `${label} must be a Zod object`).toBe(true);
  if (!isZodObject(schema)) return;

  expect(
    fields.map((field) => field.name).sort(),
    `${label} FieldSpec names`,
  ).toEqual(Object.keys(schema.shape).sort());

  for (const field of fields) {
    const optional = schema.shape[field.name].safeParse(undefined).success;
    expect(
      Boolean(field.required),
      `${label}.${field.name} required flag`,
    ).toBe(!optional);
  }
}

describe("calendar integration catalog", () => {
  it("declares every trigger FieldSpec in sync with its zod config schema", () => {
    expect(calendarIntegration.id).toBe("calendar");
    expect(calendarIntegration.connection).toBe("google");
    expect(calendarIntegration.triggers.length).toBeGreaterThan(0);

    for (const trigger of calendarIntegration.triggers) {
      expectFieldsInSync(
        trigger.configSchema,
        trigger.configFields,
        trigger.type,
      );
    }
  });

  it("declares every action FieldSpec in sync with its zod input schema", () => {
    for (const action of calendarIntegration.actions) {
      expectFieldsInSync(action.inputSchema, action.inputFields, action.type);
    }
  });

  it("has unique trigger and action types", () => {
    const triggerTypes = calendarIntegration.triggers.map((t) => t.type);
    const actionTypes = calendarIntegration.actions.map((a) => a.type);
    expect(new Set(triggerTypes).size).toBe(triggerTypes.length);
    expect(new Set(actionTypes).size).toBe(actionTypes.length);
    for (const type of triggerTypes) expect(type).toMatch(/^calendar\./);
    for (const type of actionTypes) expect(type).toMatch(/^calendar\./);
  });

  it("marks side effects consistently", () => {
    for (const action of calendarIntegration.actions) {
      if (action.undoable) {
        expect(action.sideEffect, `${action.type} undoable implies sideEffect`).toBe(true);
        expect(action.undo, `${action.type} needs undo`).toBeTypeOf("function");
      }
      if (!action.sideEffect) {
        expect(action.undoable).toBe(false);
      }
    }
  });

  it("documents that guests are never emailed", () => {
    expect(calendarIntegration.limitations?.join(" ")).toMatch(
      /attendees|invite/i,
    );
  });
});
