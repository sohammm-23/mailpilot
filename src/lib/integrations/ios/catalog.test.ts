import { describe, expect, it } from "vitest";
import type { z } from "zod";

import type { FieldSpec } from "@/lib/workflow/types";

import { iosIntegration } from "./index";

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
    expect(Boolean(field.required), `${label}.${field.name} required flag`).toBe(
      !optional,
    );
  }
}

describe("ios integration catalog", () => {
  it("declares every trigger FieldSpec in sync with its zod config schema", () => {
    expect(iosIntegration.id).toBe("ios");
    expect(iosIntegration.connection).toBe("ios");
    expect(iosIntegration.triggers).toHaveLength(11);

    for (const trigger of iosIntegration.triggers) {
      expectFieldsInSync(trigger.configSchema, trigger.configFields, trigger.type);
    }
  });

  it("declares every action FieldSpec in sync with its zod input schema", () => {
    expect(iosIntegration.actions).toHaveLength(8);

    for (const action of iosIntegration.actions) {
      expectFieldsInSync(action.inputSchema, action.inputFields, action.type);
    }
  });

  it("uses unique ios.* trigger and action types", () => {
    const triggerTypes = iosIntegration.triggers.map((trigger) => trigger.type);
    const actionTypes = iosIntegration.actions.map((action) => action.type);

    expect(new Set(triggerTypes).size).toBe(triggerTypes.length);
    expect(new Set(actionTypes).size).toBe(actionTypes.length);
    for (const type of triggerTypes) expect(type).toMatch(/^ios\./);
    for (const type of actionTypes) expect(type).toMatch(/^ios\./);
  });

  it("marks every action as a non-undoable side effect", () => {
    for (const action of iosIntegration.actions) {
      expect(action.sideEffect, `${action.type} must be a side effect`).toBe(true);
      expect(action.undoable, `${action.type} cannot be undone`).toBe(false);
      expect(action.undo).toBeUndefined();
    }
  });

  it("marks untrusted text outputs", () => {
    const message = iosIntegration.triggers.find(
      (trigger) => trigger.type === "ios.message_received",
    );
    const text = message?.outputFields.find((field) => field.name === "text");
    expect(text?.untrusted).toBe(true);

    const shared = iosIntegration.triggers.find(
      (trigger) => trigger.type === "ios.shared",
    );
    expect(
      shared?.outputFields.find((field) => field.name === "title")?.untrusted,
    ).toBe(true);
  });

  it("documents the real limitations", () => {
    const limitations = iosIntegration.limitations?.join(" ") ?? "";
    expect(limitations).toMatch(/notifications/);
    expect(limitations).toMatch(/WhatsApp/);
    expect(limitations).toMatch(/Shortcuts automations?/);
  });
});
