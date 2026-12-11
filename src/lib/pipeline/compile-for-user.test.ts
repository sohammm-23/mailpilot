import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Workflow } from "@/lib/workflow/types";

const mocks = vi.hoisted(() => ({
  compileWorkflow: vi.fn(),
  getProviderForUser: vi.fn(async () => ({ id: "fake-provider" })),
}));

vi.mock("@/lib/llm/router", () => ({
  getProviderForUser: mocks.getProviderForUser,
}));

vi.mock("@/lib/workflow/compiler/compile", () => ({
  compileWorkflow: mocks.compileWorkflow,
}));

import { compileForUser } from "./services";

const WORKFLOW: Workflow = {
  version: 2,
  trigger: { type: "gmail.new_email", config: { from: "acme.com" } },
  steps: [
    {
      id: "s1",
      type: "gmail.star",
      input: { gmailId: "{{trigger.gmailId}}" },
    },
  ],
};

beforeEach(() => {
  mocks.compileWorkflow.mockReset();
  mocks.getProviderForUser.mockClear();
});

describe("compileForUser", () => {
  it("maps a successful v2 compile and adds workflow + description", async () => {
    mocks.compileWorkflow.mockResolvedValue({
      ok: true,
      name: "Star Acme mail",
      workflow: WORKFLOW,
      warnings: ["Archived emails leave your inbox."],
    });

    const result = await compileForUser("user-1", "star mail from acme");

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("expected ok");
    expect(result.name).toBe("Star Acme mail");
    expect(result.workflow).toEqual(WORKFLOW);
    expect(result.rule).toEqual(WORKFLOW);
    expect(result.description).toContain("When new email arrives");
    expect(result.description).toContain("Star an email");
    expect(result.warnings).toEqual(["Archived emails leave your inbox."]);

    expect(mocks.compileWorkflow).toHaveBeenCalledWith(
      "star mail from acme",
      expect.objectContaining({ id: "fake-provider" }),
      expect.arrayContaining([
        expect.objectContaining({ id: "gmail" }),
        expect.objectContaining({ id: "calendar" }),
      ]),
    );
  });

  it("returns needsInfo with the question as the error", async () => {
    mocks.compileWorkflow.mockResolvedValue({
      ok: false,
      kind: "needs_info",
      message: "Which spreadsheet should I log to?",
    });

    const result = await compileForUser("user-1", "log my expenses");

    expect(result).toEqual({
      ok: false,
      error: "Which spreadsheet should I log to?",
      needsInfo: true,
    });
  });

  it.each(["unsupported", "invalid", "error"] as const)(
    "keeps %s errors without needsInfo",
    async (kind) => {
      mocks.compileWorkflow.mockResolvedValue({
        ok: false,
        kind,
        message: `failed: ${kind}`,
      });

      const result = await compileForUser("user-1", "do something");

      expect(result).toEqual({ ok: false, error: `failed: ${kind}` });
    },
  );
});
