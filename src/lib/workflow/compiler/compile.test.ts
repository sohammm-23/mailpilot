import { describe, expect, it } from "vitest";

import type { Integration, Workflow } from "@/lib/workflow/types";
import {
  MAX_INPUT_LENGTH,
  buildCompilerSystemPrompt,
  collectWarnings,
  compileWorkflow,
} from "@/lib/workflow/compiler/compile";
import { filterExamples } from "@/lib/workflow/compiler/examples";
import {
  ScriptedProvider,
  fixtureIntegrations,
} from "@/lib/workflow/compiler/test-fixtures";

const integrations = fixtureIntegrations();

const bankWorkflow: Workflow = {
  version: 2,
  trigger: { type: "ios.message_received", config: {} },
  steps: [
    {
      id: "s1",
      type: "ai.extract",
      input: {
        fields: [
          { name: "amount", type: "number", description: "amount debited" },
          { name: "merchant", type: "string", description: "who was paid" },
        ],
        text: "{{trigger.text}}",
      },
    },
    {
      id: "s2",
      type: "filter",
      input: { all: [{ left: "{{s1.amount}}", op: "gt", right: 0 }] },
    },
    {
      id: "s3",
      type: "sheets.append_row",
      input: { sheet: "Expenses", values: ["{{s1.merchant}}"] },
    },
    {
      id: "s4",
      type: "push.notify",
      input: { title: "Expense", body: "₹{{s1.amount}} at {{s1.merchant}}" },
    },
  ],
};

const bankOutput = {
  status: "ok",
  name: "Log bank debits",
  workflow: bankWorkflow,
};

describe("compileWorkflow", () => {
  it("compiles a valid workflow", async () => {
    const llm = new ScriptedProvider([bankOutput]);
    const result = await compileWorkflow(
      "When I get a bank SMS saying debited, log it to my Expenses sheet",
      llm,
      integrations,
      { now: new Date("2026-12-11T10:00:00Z"), timeZone: "Asia/Kolkata" },
    );

    expect(result).toMatchObject({
      ok: true,
      name: "Log bank debits",
      warnings: [],
    });
    if (result.ok) expect(result.workflow).toEqual(bankWorkflow);
    expect(llm.calls).toHaveLength(1);
    expect(llm.calls[0].temperature).toBe(0);
  });

  it("maps unsupported output", async () => {
    const llm = new ScriptedProvider([
      { status: "unsupported", reason: "forwarding is not supported" },
    ]);
    const result = await compileWorkflow("Forward invoices to my accountant", llm, integrations);
    expect(result).toEqual({
      ok: false,
      kind: "unsupported",
      message: "forwarding is not supported",
    });
  });

  it("maps needs_info output", async () => {
    const llm = new ScriptedProvider([
      { status: "needs_info", question: "Which sheet should I use?" },
    ]);
    const result = await compileWorkflow("Log my expenses", llm, integrations);
    expect(result).toEqual({
      ok: false,
      kind: "needs_info",
      message: "Which sheet should I use?",
    });
  });

  it("repairs after one invalid attempt", async () => {
    const invalid = {
      status: "ok",
      name: "Broken",
      workflow: {
        version: 2,
        trigger: { type: "gmail.new_email", config: {} },
        steps: [{ id: "s1", type: "gmail.start", input: {} }],
      },
    };
    const valid = {
      status: "ok",
      name: "Label orders",
      workflow: {
        version: 2,
        trigger: { type: "gmail.new_email", config: {} },
        steps: [
          {
            id: "s1",
            type: "gmail.add_label",
            input: { gmailId: "{{trigger.gmailId}}", label: "Orders" },
          },
        ],
      },
    };
    const llm = new ScriptedProvider([invalid, valid]);
    const result = await compileWorkflow("Label my orders", llm, integrations);

    expect(result.ok).toBe(true);
    expect(llm.calls).toHaveLength(2);
    const repairMessage = llm.calls[1].messages.at(-1)?.content ?? "";
    expect(repairMessage).toContain("That workflow is invalid");
    expect(repairMessage).toContain('unknown step type "gmail.start"');
  });

  it("gives up after two repair rounds", async () => {
    const invalid = () => ({
      status: "ok",
      name: "Broken",
      workflow: {
        version: 2,
        trigger: { type: "gmail.new_email", config: {} },
        steps: [{ id: "s1", type: "gmail.start", input: {} }],
      },
    });
    const llm = new ScriptedProvider([invalid(), invalid(), invalid()]);
    const result = await compileWorkflow("Do something odd", llm, integrations);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.kind).toBe("invalid");
      expect(result.message).toContain("Could not build a valid workflow");
      expect(result.message).toContain("gmail.start");
    }
    expect(llm.calls).toHaveLength(3);
  });

  it("returns unsupported when a repair round asks for it", async () => {
    const invalid = {
      status: "ok",
      name: "Broken",
      workflow: {
        version: 2,
        trigger: { type: "gmail.new_email", config: {} },
        steps: [{ id: "s1", type: "gmail.delete", input: {} }],
      },
    };
    const llm = new ScriptedProvider([
      invalid,
      { status: "unsupported", reason: "deleting emails is not supported" },
    ]);
    const result = await compileWorkflow("Delete my emails", llm, integrations);
    expect(result).toEqual({
      ok: false,
      kind: "unsupported",
      message: "deleting emails is not supported",
    });
  });

  it("rejects empty and overly long input without calling the model", async () => {
    const llm = new ScriptedProvider([]);
    const empty = await compileWorkflow("   ", llm, integrations);
    expect(empty.ok).toBe(false);

    const long = await compileWorkflow("a".repeat(MAX_INPUT_LENGTH + 1), llm, integrations);
    expect(long.ok).toBe(false);
    if (!long.ok) expect(long.kind).toBe("error");

    expect(llm.calls).toHaveLength(0);
  });

  it("returns kind error when the provider throws", async () => {
    const llm = new ScriptedProvider([]);
    const result = await compileWorkflow("Star recruiters", llm, integrations);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.kind).toBe("error");
  });
});

describe("buildCompilerSystemPrompt", () => {
  it("includes the catalog, rules and today's date", () => {
    const prompt = buildCompilerSystemPrompt(integrations, {
      now: new Date("2026-12-11T10:00:00Z"),
      timeZone: "Asia/Kolkata",
    });
    expect(prompt).toContain("Friday, 2026-12-11 (Asia/Kolkata)");
    expect(prompt).toContain("INTEGRATION CATALOG");
    expect(prompt).toContain("gmail.new_email");
    expect(prompt).toContain("NEVER invent sender addresses");
    expect(prompt).toContain('"status":"unsupported"');
    expect(prompt).toContain("needs_info");
  });

  it("only offers examples whose types are all available", () => {
    const small: Integration[] = integrations.filter((integration) =>
      ["ai", "push", "schedule"].includes(integration.id),
    );
    const prompt = buildCompilerSystemPrompt(small);
    expect(prompt).toContain("Every Monday at 9am");
    expect(prompt).not.toContain("gmail.new_email");
    expect(prompt).not.toContain("youtube.new_video");
  });

  it("drops positive examples when their types are missing", () => {
    const unrelated: Integration = {
      id: "todo",
      title: "Todo",
      description: "Fake",
      connection: "none",
      triggers: [],
      actions: [],
    };
    expect(
      filterExamples([unrelated]).every(
        (candidate) => candidate.types.length === 0,
      ),
    ).toBe(true);
    const prompt = buildCompilerSystemPrompt([unrelated]);
    expect(prompt).not.toContain("gmail.new_email");
    expect(prompt).not.toContain("youtube.new_video");
    expect(prompt).not.toContain("Every Monday at 9am");
    // Type-agnostic unsupported/needs_info examples are still useful.
    expect(prompt).toContain("Forward invoices to my accountant");
  });
});

describe("collectWarnings", () => {
  it("warns about an unguarded side effect on every new email", () => {
    const warnings = collectWarnings(
      {
        version: 2,
        trigger: { type: "gmail.new_email", config: {} },
        steps: [
          { id: "s1", type: "push.notify", input: { title: "x", body: "y" } },
        ],
      },
      integrations,
    );
    expect(warnings).toContain(
      "Runs on every new email: add a filter or ai.classify so it doesn't act on all mail.",
    );
  });

  it("does not warn when a filter guards the side effect", () => {
    const warnings = collectWarnings(
      {
        version: 2,
        trigger: { type: "gmail.new_email", config: {} },
        steps: [
          {
            id: "s1",
            type: "filter",
            input: { all: [{ left: "{{trigger.subject}}", op: "contains", right: "invoice" }] },
          },
          { id: "s2", type: "push.notify", input: { title: "x", body: "y" } },
        ],
      },
      integrations,
    );
    expect(warnings).toEqual([]);
  });

  it("does not warn when the email trigger config narrows the sender", () => {
    const warnings = collectWarnings(
      {
        version: 2,
        trigger: { type: "gmail.new_email", config: { from: "amazon.in" } },
        steps: [
          {
            id: "s1",
            type: "gmail.add_label",
            input: { gmailId: "{{trigger.gmailId}}", label: "Orders" },
          },
        ],
      },
      integrations,
    );
    expect(warnings).toEqual([]);
  });

  it("warns about archive and long workflows", () => {
    const steps = Array.from({ length: 7 }, (_, index) => ({
      id: `s${index + 1}`,
      type: "gmail.add_label",
      input: { label: `L${index + 1}` },
    }));
    steps[6].type = "gmail.archive";
    const warnings = collectWarnings(
      {
        version: 2,
        trigger: { type: "gmail.new_email", config: {} },
        steps,
      },
      integrations,
    );
    expect(warnings).toContain("Archived emails leave your inbox.");
    expect(warnings.join(" ")).toContain("7 steps");
  });
});
