import { describe, expect, it } from "vitest";

import * as engine from "@/lib/engine";

describe("engine index", () => {
  it("re-exports the public surface", () => {
    expect(typeof engine.parseRule).toBe("function");
    expect(typeof engine.describeRule).toBe("function");
    expect(typeof engine.compileAutomation).toBe("function");
    expect(typeof engine.evaluateDeterministic).toBe("function");
    expect(typeof engine.evaluateRules).toBe("function");
    expect(typeof engine.createSemanticAnswerer).toBe("function");
    expect(typeof engine.compiledRuleSchema.parse).toBe("function");
  });
});
