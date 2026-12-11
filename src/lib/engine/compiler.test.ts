import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  compileAutomation,
  MAX_INPUT_LENGTH,
  SUPPORTED_ACTIONS_MESSAGE,
} from "@/lib/engine/compiler";
import type { ChatMessage, LLMProvider } from "@/lib/llm/types";

type RecordedCall = {
  messages: ChatMessage[];
  schema: unknown;
  temperature?: number;
};

class FakeProvider implements LLMProvider {
  id = "fake";
  calls: RecordedCall[] = [];
  private responses: unknown[];

  constructor(responses: unknown[] = []) {
    this.responses = [...responses];
  }

  async generateJSON<T>(opts: {
    schema: z.ZodType<T>;
    messages: ChatMessage[];
    temperature?: number;
  }): Promise<T> {
    this.calls.push({
      messages: opts.messages,
      schema: opts.schema,
      temperature: opts.temperature,
    });
    if (this.responses.length === 0) {
      throw new Error("FakeProvider: no queued response");
    }
    return opts.schema.parse(this.responses.shift());
  }
}

function outputWith(
  conditions: unknown,
  actions: unknown,
  name = "Test automation",
): Record<string, unknown> {
  return {
    status: "ok",
    name,
    rule: {
      trigger: { type: "new_email" },
      conditions,
      actions,
    },
  };
}

function unsupportedWith(reason: string): Record<string, unknown> {
  return { status: "unsupported", reason };
}

const validOutput = outputWith(
  { all: [{ type: "from_domain", value: "acme.com" }] },
  [{ type: "star" }],
  "Acme mail",
);

describe("compileAutomation", () => {
  it("compiles a supported request and returns a description", async () => {
    const provider = new FakeProvider([validOutput]);

    const result = await compileAutomation(
      "  Star emails from acme.com  ",
      provider,
    );

    if (!result.ok) throw new Error(result.error);
    expect(result.rule.conditions.all).toEqual([
      { type: "from_domain", value: "acme.com" },
    ]);
    expect(result.description).toBe(
      "When a new email arrives from a domain ending in acme.com, then star it.",
    );
    expect(result.warnings).toEqual([]);
    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0].temperature).toBe(0);
    expect(provider.calls[0].messages).toHaveLength(2);
    expect(provider.calls[0].messages[1].content).toBe(
      "Star emails from acme.com",
    );
    const system = provider.calls[0].messages[0].content;
    expect(system).toContain("Examples:");
    expect(system).toContain("semantic");
    expect(system).toContain('"status":"ok"');
    expect(system).toContain('"status":"unsupported"');
    expect(system).toContain("need a reply");
    expect(system).toContain("remove the star");
  });

  it.each([
    "star emails that need a reply",
    "remove the star from newsletters",
    "label emails from people I blocked on LinkedIn",
    "notify me about deleted account warnings",
    "send me a telegram alert when my order ships",
  ])(
    "passes condition/action false-positive %j to the LLM",
    async (text) => {
      const provider = new FakeProvider([validOutput]);

      const result = await compileAutomation(text, provider);

      expect(result.ok).toBe(true);
      expect(provider.calls).toHaveLength(1);
      expect(provider.calls[0].messages[1].content).toBe(text);
    },
  );

  it("warns about unconditional rules and archive actions", async () => {
    const provider = new FakeProvider([
      outputWith({ all: [] }, [{ type: "archive" }]),
    ]);

    const result = await compileAutomation("Archive everything", provider);

    if (!result.ok) throw new Error(result.error);
    expect(result.warnings).toEqual([
      "This rule has no conditions: this will run on every email.",
      "Archived emails leave your inbox.",
    ]);
  });

  it.each([
    [
      "forward invoices to my accountant",
      "forwarding emails is not supported",
      /forwarding emails/,
    ],
    [
      "delete promotional emails",
      "deleting emails is not supported",
      /deleting emails/,
    ],
  ])(
    "maps an unsupported response for %j to ok:false",
    async (text, reason, pattern) => {
      const provider = new FakeProvider([unsupportedWith(reason)]);

      const result = await compileAutomation(text, provider);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error).toMatch(pattern);
      expect(result.error).toContain(SUPPORTED_ACTIONS_MESSAGE);
      expect(provider.calls).toHaveLength(1);
    },
  );

  it("allows a Telegram notification even though it says 'send'", async () => {
    const provider = new FakeProvider([validOutput]);

    const result = await compileAutomation(
      "Send me a Telegram notification when an invoice arrives",
      provider,
    );

    expect(result.ok).toBe(true);
    expect(provider.calls).toHaveLength(1);
  });

  it("rejects empty and over-long descriptions", async () => {
    const provider = new FakeProvider([validOutput]);

    const empty = await compileAutomation("   ", provider);
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.error).toMatch(/describe/i);

    const tooLong = await compileAutomation(
      "a".repeat(MAX_INPUT_LENGTH + 1),
      provider,
    );
    expect(tooLong.ok).toBe(false);
    if (!tooLong.ok) expect(tooLong.error).toContain("500");

    expect(provider.calls).toHaveLength(0);
  });

  it("accepts exactly the 500 character limit", async () => {
    const provider = new FakeProvider([validOutput]);

    const result = await compileAutomation("a".repeat(MAX_INPUT_LENGTH), provider);

    expect(result.ok).toBe(true);
    expect(provider.calls).toHaveLength(1);
  });

  it("rejects ok output whose rule contains an unsupported action", async () => {
    const provider = new FakeProvider([
      outputWith({ all: [] }, [{ type: "forward", to: "boss@example.com" }]),
    ]);

    const result = await compileAutomation("Star invoices", provider);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/Could not compile/);
      expect(result.error).toContain(SUPPORTED_ACTIONS_MESSAGE);
    }
    expect(provider.calls).toHaveLength(1);
  });

  it("rejects malformed LLM output", async () => {
    const provider = new FakeProvider([{ name: "", rule: {} }]);

    const result = await compileAutomation("Star invoices", provider);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/Could not compile/);
  });

  it("handles provider failures gracefully", async () => {
    const provider = new FakeProvider([]);

    const result = await compileAutomation("Star invoices", provider);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/right now/);
  });
});
