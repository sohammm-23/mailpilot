import { z } from "zod";

/** Settings form validation. API keys are write-only: empty means "keep". */

export const llmProviderSchema = z.enum([
  "default",
  "gemini",
  "openai",
  "anthropic",
  "groq",
  "openrouter",
  "ollama",
]);

export const llmModelSchema = z
  .string()
  .trim()
  .max(120, "Keep the model name to 120 characters or fewer.");

export const llmApiKeySchema = z
  .string()
  .trim()
  .max(500, "That key is too long.");

export const llmBaseUrlSchema = z
  .string()
  .trim()
  .max(500, "That URL is too long.")
  .url("Enter a full URL, for example http://localhost:11434");

export const saveLlmSettingsSchema = z
  .object({
    provider: llmProviderSchema,
    model: llmModelSchema.optional().default(""),
    apiKey: llmApiKeySchema.optional().default(""),
    baseUrl: llmBaseUrlSchema.optional().or(z.literal("")).default(""),
  })
  .superRefine((value, ctx) => {
    if (value.provider === "ollama" && value.baseUrl.trim() === "") {
      ctx.addIssue({
        code: "custom",
        path: ["baseUrl"],
        message: "Ollama needs a base URL, for example http://localhost:11434",
      });
    }
  });

export type SaveLlmSettingsInput = z.infer<typeof saveLlmSettingsSchema>;
export type LlmProviderInput = z.infer<typeof llmProviderSchema>;
