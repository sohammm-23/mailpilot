import { describe, expect, it, vi } from "vitest";
import type { z } from "zod";

import type { FieldSpec } from "@/lib/workflow/types";

import { sheetsIntegration } from "./index";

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

describe("sheets integration catalog", () => {
  it("declares every trigger FieldSpec in sync with its zod config schema", () => {
    expect(sheetsIntegration.id).toBe("sheets");
    expect(sheetsIntegration.connection).toBe("google");
    expect(sheetsIntegration.triggers.length).toBeGreaterThan(0);

    for (const trigger of sheetsIntegration.triggers) {
      expectFieldsInSync(
        trigger.configSchema,
        trigger.configFields,
        trigger.type,
      );
    }
  });

  it("declares every action FieldSpec in sync with its zod input schema", () => {
    for (const action of sheetsIntegration.actions) {
      expectFieldsInSync(action.inputSchema, action.inputFields, action.type);
    }
  });

  it("has unique sheets.* trigger and action types", () => {
    const triggerTypes = sheetsIntegration.triggers.map((t) => t.type);
    const actionTypes = sheetsIntegration.actions.map((a) => a.type);
    expect(new Set(triggerTypes).size).toBe(triggerTypes.length);
    expect(new Set(actionTypes).size).toBe(actionTypes.length);
    for (const type of triggerTypes) expect(type).toMatch(/^sheets\./);
    for (const type of actionTypes) expect(type).toMatch(/^sheets\./);
  });

  it("marks side effects consistently", () => {
    for (const action of sheetsIntegration.actions) {
      if (action.undoable) {
        expect(action.sideEffect, `${action.type} undoable implies sideEffect`).toBe(true);
        expect(action.undo, `${action.type} needs undo`).toBeTypeOf("function");
      }
      if (!action.sideEffect) {
        expect(action.undoable).toBe(false);
      }
    }
  });

  it("teaches the compiler the Expenses convention in append_row", () => {
    const append = sheetsIntegration.actions.find(
      (action) => action.type === "sheets.append_row",
    );
    expect(append).toBeDefined();
    expect(append?.description).toMatch(/Expenses/);
    expect(append?.description).toMatch(/Date, Merchant, Category, Amount/);
    expect(append?.description).toMatch(/Food, Groceries/);
  });

  it("documents the drive.file privacy limitation", () => {
    expect(sheetsIntegration.limitations?.join(" ")).toMatch(/drive\.file/);
  });

  it("every trigger hydrates and every action executes", () => {
    for (const trigger of sheetsIntegration.triggers) {
      expect(trigger.hydrate).toBeTypeOf("function");
    }
    for (const action of sheetsIntegration.actions) {
      expect(action.execute).toBeTypeOf("function");
      expect(vi.isMockFunction(action.execute)).toBe(false);
    }
  });
});
