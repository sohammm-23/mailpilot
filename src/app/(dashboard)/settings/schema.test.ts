import { describe, expect, it } from "vitest";

import { llmApiKeySchema, saveLlmSettingsSchema } from "./schema";

describe("llmApiKeySchema", () => {
  it("accepts an empty string so a saved key can be kept", () => {
    expect(llmApiKeySchema.safeParse("").success).toBe(true);
  });

  it("rejects absurdly long keys", () => {
    expect(llmApiKeySchema.safeParse("k".repeat(501)).success).toBe(false);
  });

  it("trims surrounding whitespace", () => {
    const result = llmApiKeySchema.safeParse("  sk-test  ");
    expect(result.success).toBe(true);
    expect(result.data).toBe("sk-test");
  });
});

describe("saveLlmSettingsSchema", () => {
  it("accepts the default provider with no key", () => {
    const result = saveLlmSettingsSchema.safeParse({ provider: "default" });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toMatchObject({
        provider: "default",
        model: "",
        apiKey: "",
        baseUrl: "",
      });
    }
  });

  it("accepts a hosted provider with a key and optional model", () => {
    const result = saveLlmSettingsSchema.safeParse({
      provider: "openai",
      model: "gpt-4.1-mini",
      apiKey: "sk-test",
    });

    expect(result.success).toBe(true);
  });

  it("rejects an unknown provider", () => {
    expect(
      saveLlmSettingsSchema.safeParse({ provider: "chatgpt" }).success,
    ).toBe(false);
  });

  it("requires a base URL for Ollama", () => {
    expect(saveLlmSettingsSchema.safeParse({ provider: "ollama" }).success).toBe(
      false,
    );
    expect(
      saveLlmSettingsSchema.safeParse({
        provider: "ollama",
        baseUrl: "http://localhost:11434",
      }).success,
    ).toBe(true);
  });

  it("rejects a base URL that is not a URL", () => {
    expect(
      saveLlmSettingsSchema.safeParse({
        provider: "openrouter",
        baseUrl: "not a url",
      }).success,
    ).toBe(false);
  });

  it("allows OpenRouter without a base URL", () => {
    expect(
      saveLlmSettingsSchema.safeParse({ provider: "openrouter" }).success,
    ).toBe(true);
  });

  it("rejects a model name longer than 120 characters", () => {
    expect(
      saveLlmSettingsSchema.safeParse({
        provider: "groq",
        model: "m".repeat(121),
      }).success,
    ).toBe(false);
  });
});
