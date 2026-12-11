import { describe, expect, it } from "vitest";
import { z } from "zod";

import { createRegistry } from "@/lib/workflow/registry";
import type { ActionDef, Integration, TriggerDef } from "@/lib/workflow/types";

function trigger(type: string): TriggerDef {
  return {
    type,
    title: type,
    description: `${type} trigger`,
    configSchema: z.object({}),
    configFields: [],
    outputFields: [{ name: "text", type: "string", description: "text" }],
    hydrate: async () => ({}),
  };
}

function action(
  type: string,
  extra: Partial<ActionDef> = {},
): ActionDef {
  return {
    type,
    title: type,
    description: `${type} action`,
    inputSchema: z.object({ type: z.string().optional() }),
    inputFields: [],
    outputFields: [{ name: "ok", type: "boolean", description: "ok" }],
    sideEffect: false,
    undoable: false,
    execute: async () => ({ output: { ok: true }, summary: "ok" }),
    ...extra,
  };
}

function integration(
  id: string,
  triggers: TriggerDef[] = [],
  actions: ActionDef[] = [],
): Integration {
  return {
    id,
    title: id,
    description: `${id} integration`,
    connection: "none",
    triggers,
    actions,
  };
}

describe("createRegistry", () => {
  it("looks up triggers and actions by type", () => {
    const registry = createRegistry([
      integration("a", [trigger("a.event")], [action("a.do")]),
    ]);

    expect(registry.getTrigger("a.event").type).toBe("a.event");
    expect(registry.getAction("a.do").type).toBe("a.do");
  });

  it("lists every integration", () => {
    const registry = createRegistry([
      integration("a"),
      integration("b"),
    ]);

    expect(registry.listIntegrations().map((item) => item.id)).toEqual([
      "a",
      "b",
    ]);
  });

  it("throws on unknown types", () => {
    const registry = createRegistry([]);
    expect(() => registry.getTrigger("missing")).toThrow(
      'Unknown trigger type "missing"',
    );
    expect(() => registry.getAction("missing")).toThrow(
      'Unknown action type "missing"',
    );
  });

  it("throws on duplicate trigger or action types", () => {
    expect(() =>
      createRegistry([
        integration("a", [trigger("same")]),
        integration("b", [trigger("same")]),
      ]),
    ).toThrow('Duplicate trigger type "same"');

    expect(() =>
      createRegistry([
        integration("a", [], [action("same")]),
        integration("b", [], [action("same")]),
      ]),
    ).toThrow('Duplicate action type "same"');
  });

  it("throws on duplicate integration ids", () => {
    expect(() =>
      createRegistry([integration("same"), integration("same")]),
    ).toThrow('Duplicate integration id "same"');
  });

  it("uses dynamicOutputFields for a step when present", () => {
    const dynamic = action("dynamic", {
      outputFields: [{ name: "static", type: "string", description: "static" }],
      dynamicOutputFields: (input) => [
        {
          name: String(input.field ?? "none"),
          type: "string",
          description: "dynamic",
        },
      ],
    });
    const registry = createRegistry([integration("a", [], [dynamic])]);

    expect(
      registry.outputFieldsFor({
        id: "s1",
        type: "dynamic",
        input: { field: "amount" },
      }),
    ).toEqual([{ name: "amount", type: "string", description: "dynamic" }]);
  });

  it("falls back to static outputFields", () => {
    const registry = createRegistry([
      integration("a", [], [action("static")]),
    ]);

    expect(
      registry.outputFieldsFor({ id: "s1", type: "static", input: {} }),
    ).toEqual([{ name: "ok", type: "boolean", description: "ok" }]);
  });
});
