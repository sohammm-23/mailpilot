import { describe, expect, it } from "vitest";

import {
  COMPILER_EXAMPLES,
  filterExamples,
} from "@/lib/workflow/compiler/examples";
import { validateWorkflow } from "@/lib/workflow/compiler/validate";
import { fixtureIntegrations } from "@/lib/workflow/compiler/test-fixtures";

const integrations = fixtureIntegrations();

describe("compiler examples", () => {
  it("ships 8 to 10 examples", () => {
    expect(COMPILER_EXAMPLES.length).toBeGreaterThanOrEqual(8);
    expect(COMPILER_EXAMPLES.length).toBeLessThanOrEqual(10);
  });

  it("every positive example is a valid workflow against the fixture catalog", () => {
    for (const example of COMPILER_EXAMPLES) {
      if (example.response.status !== "ok") continue;
      expect(
        validateWorkflow(example.response.workflow, integrations),
        example.request,
      ).toEqual({ ok: true });
    }
  });

  it("covers the required outcomes", () => {
    const statuses = COMPILER_EXAMPLES.map(
      (example) => example.response.status,
    );
    expect(statuses).toContain("unsupported");
    expect(statuses).toContain("needs_info");
    expect(statuses).toContain("ok");
    const reasons = COMPILER_EXAMPLES.filter(
      (example) => example.response.status === "unsupported",
    ).map((example) =>
      example.response.status === "unsupported" ? example.response.reason : "",
    );
    expect(reasons.join(" ")).toContain("forward");
    expect(reasons.join(" ")).toContain("Instagram");
  });

  it("filters examples down to the available integration types", () => {
    const gmailOnly = integrations.filter((integration) =>
      ["gmail", "core", "ai"].includes(integration.id),
    );
    const filtered = filterExamples(gmailOnly);
    const requests = filtered.map((example) => example.request).join("\n");
    expect(requests).toContain("recruiters");
    expect(requests).not.toContain("my Expenses sheet");
    expect(requests).not.toContain("my YouTube channel");
  });
});
