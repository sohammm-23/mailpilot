import { describe, expect, it } from "vitest";

import {
  compilerOutputSchema,
  stepSchema,
} from "@/lib/workflow/compiler/schema";

function okOutput(overrides: Record<string, unknown> = {}) {
  return {
    status: "ok",
    name: "Bank alerts",
    workflow: {
      version: 2,
      trigger: { type: "gmail.new_email", config: {} },
      steps: [{ id: "s1", type: "gmail.star", input: {} }],
    },
    ...overrides,
  };
}

describe("compilerOutputSchema", () => {
  it("accepts a valid ok output", () => {
    const parsed = compilerOutputSchema.parse(okOutput());
    expect(parsed.status).toBe("ok");
    if (parsed.status === "ok") {
      expect(parsed.workflow.steps[0].id).toBe("s1");
    }
  });

  it("accepts unsupported and needs_info outputs", () => {
    expect(
      compilerOutputSchema.parse({
        status: "unsupported",
        reason: "forwarding is not supported",
      }).status,
    ).toBe("unsupported");
    expect(
      compilerOutputSchema.parse({
        status: "needs_info",
        question: "Which sheet should I use?",
      }).status,
    ).toBe("needs_info");
  });

  it("accepts an ok output with notDone entries", () => {
    const parsed = compilerOutputSchema.parse(
      okOutput({ notDone: ["Forwarding email is not supported."] }),
    );
    expect(parsed.status).toBe("ok");
    if (parsed.status === "ok") {
      expect(parsed.notDone).toEqual(["Forwarding email is not supported."]);
    }
  });

  it("rejects notDone entries that are empty or too numerous", () => {
    expect(() =>
      compilerOutputSchema.parse(okOutput({ notDone: [""] })),
    ).toThrow();
    expect(() =>
      compilerOutputSchema.parse(
        okOutput({ notDone: Array.from({ length: 11 }, (_, i) => `part ${i}`) }),
      ),
    ).toThrow();
    expect(() => compilerOutputSchema.parse(okOutput({ notDone: [] }))).toThrow();
  });

  it("rejects an unknown status", () => {
    expect(() =>
      compilerOutputSchema.parse({ status: "maybe", reason: "x" }),
    ).toThrow();
  });

  it("rejects extra keys on the ok shape", () => {
    expect(() =>
      compilerOutputSchema.parse(okOutput({ extra: true })),
    ).toThrow();
  });

  it("requires a 3..60 character name", () => {
    expect(() => compilerOutputSchema.parse(okOutput({ name: "ab" }))).toThrow();
    expect(() =>
      compilerOutputSchema.parse(okOutput({ name: "a".repeat(61) })),
    ).toThrow();
  });

  it("requires step ids like s1", () => {
    expect(() =>
      stepSchema.parse({ id: "1", type: "gmail.star", input: {} }),
    ).toThrow();
    expect(() =>
      stepSchema.parse({ id: "s1", type: "gmail.star", input: {} }),
    ).not.toThrow();
  });

  it("requires 1..10 steps", () => {
    const step = { id: "s1", type: "gmail.star", input: {} };
    expect(() =>
      compilerOutputSchema.parse({
        ...okOutput(),
        workflow: {
          version: 2,
          trigger: { type: "gmail.new_email", config: {} },
          steps: [],
        },
      }),
    ).toThrow();
    expect(() =>
      compilerOutputSchema.parse({
        ...okOutput(),
        workflow: {
          version: 2,
          trigger: { type: "gmail.new_email", config: {} },
          steps: Array.from({ length: 11 }, (_, index) => ({
            ...step,
            id: `s${index + 1}`,
          })),
        },
      }),
    ).toThrow();
  });

  it("requires version 2", () => {
    expect(() =>
      compilerOutputSchema.parse({
        ...okOutput(),
        workflow: {
          version: 1,
          trigger: { type: "gmail.new_email", config: {} },
          steps: [{ id: "s1", type: "gmail.star", input: {} }],
        },
      }),
    ).toThrow();
  });

  it("accepts conditions and when guards", () => {
    expect(() =>
      stepSchema.parse({
        id: "s1",
        type: "gmail.star",
        input: {},
        when: [{ left: "{{s1.answer}}", op: "is_true" }],
      }),
    ).not.toThrow();
  });
});
