import { describe, expect, it } from "vitest";

import type { Integration, Workflow } from "@/lib/workflow/types";
import { estimateTokens } from "@/lib/workflow/compiler/catalog";
import {
  MAX_INPUT_LENGTH,
  STAGE2_PROMPT_TOKEN_BUDGET,
  buildBudgetedCompilerPrompt,
  buildCompilerSystemPrompt,
  buildRouterSystemPrompt,
  collectWarnings,
  compileWorkflow,
  selectIntegrations,
} from "@/lib/workflow/compiler/compile";
import { filterExamples } from "@/lib/workflow/compiler/examples";
import {
  ScriptedProvider,
  fixtureIntegrations,
} from "@/lib/workflow/compiler/test-fixtures";

const integrations = fixtureIntegrations();
const compileOptions = {
  now: new Date("2026-12-11T10:00:00Z"),
  timeZone: "Asia/Kolkata",
};

/** Stage-1 routing response. */
const route = (ids: string[]) => ({ integrations: ids });

const needsInfo = (question: string) => ({ status: "needs_info", question });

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

const invalidWorkflow = (type = "gmail.start") => ({
  status: "ok",
  name: "Broken",
  workflow: {
    version: 2,
    trigger: { type: "gmail.new_email", config: {} },
    steps: [{ id: "s1", type, input: {} }],
  },
});

const labelOutput = {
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

describe("compileWorkflow", () => {
  it("compiles a valid workflow after routing", async () => {
    const llm = new ScriptedProvider([
      route(["ios", "sheets", "push"]),
      bankOutput,
    ]);
    const result = await compileWorkflow(
      "When I get a bank SMS saying debited, log it to my Expenses sheet",
      llm,
      integrations,
      compileOptions,
    );

    expect(result).toMatchObject({
      ok: true,
      name: "Log bank debits",
      warnings: [],
    });
    if (result.ok) expect(result.workflow).toEqual(bankWorkflow);
    expect(llm.calls).toHaveLength(2);
    expect(llm.calls.every((call) => call.temperature === 0)).toBe(true);
  });

  it("maps unsupported output", async () => {
    const llm = new ScriptedProvider([
      route([]),
      { status: "unsupported", reason: "forwarding is not supported" },
    ]);
    const result = await compileWorkflow(
      "Forward invoices to my accountant",
      llm,
      integrations,
    );
    expect(result).toEqual({
      ok: false,
      kind: "unsupported",
      message: "forwarding is not supported",
    });
  });

  it("maps needs_info output", async () => {
    const llm = new ScriptedProvider([
      route([]),
      needsInfo("Which sheet should I use?"),
    ]);
    const result = await compileWorkflow("Log my expenses", llm, integrations);
    expect(result).toEqual({
      ok: false,
      kind: "needs_info",
      message: "Which sheet should I use?",
    });
  });

  it("repairs after one invalid attempt", async () => {
    const llm = new ScriptedProvider([
      route(["gmail"]),
      invalidWorkflow(),
      labelOutput,
    ]);
    const result = await compileWorkflow("Label my orders", llm, integrations);

    expect(result.ok).toBe(true);
    expect(llm.calls).toHaveLength(3);
    const repairMessage = llm.calls[2].messages.at(-1)?.content ?? "";
    expect(repairMessage).toContain("That workflow is invalid");
    expect(repairMessage).toContain('unknown step type "gmail.start"');
  });

  it("gives up after two repair rounds", async () => {
    const llm = new ScriptedProvider([
      route(["gmail"]),
      invalidWorkflow(),
      invalidWorkflow(),
      invalidWorkflow(),
    ]);
    const result = await compileWorkflow("Do something odd", llm, integrations);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.kind).toBe("invalid");
      expect(result.message).toContain("Could not build a valid workflow");
      expect(result.message).toContain("gmail.start");
    }
    expect(llm.calls).toHaveLength(4);
  });

  it("returns unsupported when a repair round asks for it", async () => {
    const llm = new ScriptedProvider([
      route(["gmail"]),
      invalidWorkflow("gmail.delete"),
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

    const long = await compileWorkflow(
      "a".repeat(MAX_INPUT_LENGTH + 1),
      llm,
      integrations,
    );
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

  it("surfaces skipped parts as Skipped warnings", async () => {
    const llm = new ScriptedProvider([
      route(["ios", "sheets", "push"]),
      {
        ...bankOutput,
        notDone: ["Reading iPhone Reminders is not supported."],
      },
    ]);
    const result = await compileWorkflow(
      "When I get a bank SMS saying debited, log it to my Expenses sheet and read my reminders",
      llm,
      integrations,
      compileOptions,
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.warnings).toContain(
        "Skipped: Reading iPhone Reminders is not supported.",
      );
      expect(result.workflow).toEqual(bankWorkflow);
    }
  });

  it("keeps a partially supported request successful when warnings also apply", async () => {
    const llm = new ScriptedProvider([
      route(["gmail"]),
      {
        status: "ok",
        name: "Star Amazon mail",
        workflow: {
          version: 2,
          trigger: { type: "gmail.new_email", config: {} },
          steps: [
            {
              id: "s1",
              type: "gmail.star",
              input: { gmailId: "{{trigger.gmailId}}" },
            },
          ],
        },
        notDone: ["Forwarding email is not supported."],
      },
    ]);
    const result = await compileWorkflow(
      "When I get an Amazon email, star it and forward it to my wife",
      llm,
      integrations,
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      // The unguarded-side-effect warning and the skipped part both surface.
      expect(result.warnings).toContain(
        "Runs on every new email: add a filter or ai.classify so it doesn't act on all mail.",
      );
      expect(result.warnings).toContain(
        "Skipped: Forwarding email is not supported.",
      );
    }
  });
});

describe("two-stage routing", () => {
  it("stage 1 sees only the index; stage 2 sees only selected + core + ai", async () => {
    const llm = new ScriptedProvider([
      route(["gmail"]),
      needsInfo("Which label?"),
    ]);
    await compileWorkflow("star recruiter emails", llm, integrations);

    const routerPrompt = llm.calls[0].messages[0].content;
    expect(routerPrompt).toContain("INTEGRATION INDEX");
    expect(routerPrompt).toContain("gmail.new_email");
    expect(routerPrompt).not.toContain("outputs:");
    expect(routerPrompt).not.toContain("sideEffect:");
    expect(routerPrompt).not.toContain("gmailId");

    const stage2Prompt = llm.calls[1].messages[0].content;
    expect(stage2Prompt).toContain("### gmail");
    expect(stage2Prompt).toContain("### core");
    expect(stage2Prompt).toContain("### ai");
    expect(stage2Prompt).not.toContain("### calendar");
    expect(stage2Prompt).not.toContain("### push");
  });

  it("ignores unknown integration ids", async () => {
    const llm = new ScriptedProvider([
      route(["gmail", "nope"]),
      needsInfo("Which label?"),
    ]);
    await compileWorkflow("star recruiter emails", llm, integrations);
    const stage2Prompt = llm.calls[1].messages[0].content;
    expect(stage2Prompt).toContain("### gmail");
    expect(stage2Prompt).not.toContain("### nope");
    expect(selectIntegrations(integrations, ["gmail", "nope"]).map((i) => i.id)).toEqual([
      "core",
      "ai",
      "gmail",
    ]);
  });

  it("pre-selects integrations by keyword when routing returns none", async () => {
    const llm = new ScriptedProvider([
      route([]),
      needsInfo("Which calendar?"),
    ]);
    await compileWorkflow(
      "add IRCTC tickets to my calendar",
      llm,
      integrations,
    );
    const stage2Prompt = llm.calls[1].messages[0].content;
    expect(stage2Prompt).toContain("### calendar");
    expect(stage2Prompt).not.toContain("### gmail");
  });

  it("falls back to core + ai when nothing is selected", async () => {
    const llm = new ScriptedProvider([
      route([]),
      needsInfo("What should I do?"),
    ]);
    await compileWorkflow(
      "frobnicate the flux capacitor",
      llm,
      integrations,
    );
    const stage2Prompt = llm.calls[1].messages[0].content;
    expect(stage2Prompt).toContain("### core");
    expect(stage2Prompt).toContain("### ai");
    expect(stage2Prompt).not.toContain("### gmail");
    expect(stage2Prompt).not.toContain("### calendar");
  });

  it("short-circuits a confident stage-1 unsupported", async () => {
    const llm = new ScriptedProvider([
      {
        integrations: [],
        status: "unsupported",
        reason: "posting to Instagram is not supported",
      },
    ]);
    const result = await compileWorkflow(
      "post a story on Instagram every morning",
      llm,
      integrations.filter((i) => !["schedule"].includes(i.id)),
    );
    expect(result).toEqual({
      ok: false,
      kind: "unsupported",
      message: "posting to Instagram is not supported",
    });
    expect(llm.calls).toHaveLength(1);
  });

  it("does not trust a stage-1 rejection when the request names one of our apps", async () => {
    const llm = new ScriptedProvider([
      { integrations: [], status: "unsupported", reason: "forwarding is not supported" },
      {
        status: "unsupported",
        reason: "MailPilot cannot forward emails (drafts only).",
      },
    ]);
    const result = await compileWorkflow(
      "forward invoice emails to my accountant",
      llm,
      integrations,
    );
    // Stage 2 ran (2 calls) and gave the catalog-grounded answer.
    expect(llm.calls).toHaveLength(2);
    expect(result).toMatchObject({ ok: false, kind: "unsupported" });
  });

  it("tells the router to short-circuit only when the entire request is impossible", () => {
    const prompt = buildRouterSystemPrompt(integrations);
    expect(prompt).toContain("ENTIRE request");
    expect(prompt).toContain("do NOT set status");
    expect(prompt).toContain("even one part");
  });

  it("validates against the full registry even when routing hides a type", async () => {
    const calendarOnly = {
      status: "ok",
      name: "Calendar test",
      workflow: {
        version: 2,
        trigger: { type: "gmail.new_email", config: {} },
        steps: [
          {
            id: "s1",
            type: "calendar.create_event",
            input: {
              title: "Test",
              start: "2026-01-01",
              end: "2026-01-01",
              allDay: true,
            },
          },
        ],
      },
    };
    const llm = new ScriptedProvider([route(["gmail"]), calendarOnly]);
    const result = await compileWorkflow(
      "star recruiter emails",
      llm,
      integrations,
    );
    expect(result.ok).toBe(true);
  });

  it("keeps the stage-2 prompt under budget by trimming examples", () => {
    const full = buildCompilerSystemPrompt(integrations, compileOptions);
    expect(estimateTokens(full)).toBeGreaterThan(1000);
    const budgeted = buildBudgetedCompilerPrompt(
      integrations,
      compileOptions,
      { budgetTokens: 1000, exampleLimit: 3 },
    );
    expect(budgeted.trimmed).toBe(true);
    expect(budgeted.examples.length).toBeLessThanOrEqual(3);
    for (const example of budgeted.examples) {
      expect(example.types.length).toBeGreaterThan(0);
    }
    expect(estimateTokens(budgeted.prompt)).toBeLessThan(
      estimateTokens(full),
    );
  });

  it("does not trim examples for a normal routed selection", () => {
    const selected = selectIntegrations(integrations, ["gmail"]);
    const budgeted = buildBudgetedCompilerPrompt(selected, compileOptions);
    expect(budgeted.trimmed).toBe(false);
    expect(estimateTokens(budgeted.prompt)).toBeLessThanOrEqual(
      STAGE2_PROMPT_TOKEN_BUDGET,
    );
  });
});

describe("buildCompilerSystemPrompt", () => {
  it("includes the catalog, rules and today's date", () => {
    const prompt = buildCompilerSystemPrompt(integrations, compileOptions);
    expect(prompt).toContain("Friday, 2026-12-11 (Asia/Kolkata)");
    expect(prompt).toContain("INTEGRATION CATALOG");
    expect(prompt).toContain("gmail.new_email");
    expect(prompt).toContain("NEVER invent sender addresses");
    expect(prompt).toContain('"status":"unsupported"');
    expect(prompt).toContain("needs_info");
    expect(prompt).toContain("gmail.trash");
    expect(prompt).toContain("addresses or numbers the USER wrote");
    expect(prompt).toContain("EXFILTRATION");
    expect(prompt).toContain("markets.price_alert");
  });

  it("documents partial support and the one-off run-once trigger", () => {
    const prompt = buildCompilerSystemPrompt(integrations, compileOptions);
    expect(prompt).toContain("notDone");
    expect(prompt).toContain("Partial support");
    expect(prompt).toContain("core.run_once");
    // The run-once few-shot example is offered because core.run_once exists.
    expect(prompt).toContain("Add my mom's birthday on 12 March every year");
    expect(prompt).toContain("push me today's date and any reminders");
    expect(prompt).toContain("forward it to wife@example.com");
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
            input: {
              all: [
                {
                  left: "{{trigger.subject}}",
                  op: "contains",
                  right: "invoice",
                },
              ],
            },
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
