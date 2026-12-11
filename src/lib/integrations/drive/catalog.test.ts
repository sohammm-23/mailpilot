import { describe, expect, it, vi } from "vitest";
import type { z } from "zod";

import type { FieldSpec } from "@/lib/workflow/types";

import { driveIntegration } from "./index";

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

describe("drive integration catalog", () => {
  it("declares every action FieldSpec in sync with its zod input schema", () => {
    expect(driveIntegration.id).toBe("drive");
    expect(driveIntegration.connection).toBe("google");

    for (const action of driveIntegration.actions) {
      expectFieldsInSync(action.inputSchema, action.inputFields, action.type);
    }
  });

  it("has unique drive.* action types", () => {
    const actionTypes = driveIntegration.actions.map((action) => action.type);
    expect(new Set(actionTypes).size).toBe(actionTypes.length);
    for (const type of actionTypes) expect(type).toMatch(/^drive\./);
  });

  it("marks side effects consistently", () => {
    for (const action of driveIntegration.actions) {
      if (action.undoable) {
        expect(action.sideEffect, `${action.type} undoable implies sideEffect`).toBe(true);
        expect(action.undo, `${action.type} needs undo`).toBeTypeOf("function");
      }
      if (!action.sideEffect) {
        expect(action.undoable).toBe(false);
      }
    }
  });

  it("documents the drive.file privacy limitation", () => {
    expect(driveIntegration.limitations?.join(" ")).toMatch(/drive\.file/);
  });

  it("every action executes", () => {
    for (const action of driveIntegration.actions) {
      expect(action.execute).toBeTypeOf("function");
      expect(vi.isMockFunction(action.execute)).toBe(false);
    }
  });
});
