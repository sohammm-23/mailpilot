import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { llmSettings } from "@/lib/db/schema";
import { decrypt } from "@/lib/crypto";
import { getEnv } from "@/lib/env";
import {
  LLMProviderError,
  LLMRateLimitError,
  type ChatMessage,
  type LLMProvider,
} from "@/lib/llm/types";
import { AnthropicProvider } from "@/lib/llm/providers/anthropic";
import {
  DEFAULT_OPENAI_MODEL,
  OpenAICompatibleProvider,
} from "@/lib/llm/providers/openai-compatible";
import { GeminiProvider } from "@/lib/llm/providers/gemini";

export const GROQ_BASE_URL = "https://api.groq.com/openai/v1";
export const GROQ_DEFAULT_MODEL = "llama-3.1-8b-instant";
export const OPENAI_BASE_URL = "https://api.openai.com/v1";
export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
export const OLLAMA_BASE_URL = "http://localhost:11434/v1";

/**
 * Try providers in order. Rate limits and provider failures fall through to
 * the next provider; if every provider fails, the last error is rethrown.
 */
export function createRouter(providers: LLMProvider[]): LLMProvider {
  if (providers.length === 0) {
    throw new Error("createRouter requires at least one provider");
  }

  return {
    id:
      providers.length === 1
        ? providers[0].id
        : `router(${providers.map((provider) => provider.id).join(" > ")})`,

    async generateJSON<T>(opts: {
      schema: import("zod").ZodType<T>;
      messages: ChatMessage[];
      temperature?: number;
    }): Promise<T> {
      let lastError: LLMRateLimitError | LLMProviderError | undefined;

      for (const provider of providers) {
        try {
          return await provider.generateJSON(opts);
        } catch (error) {
          if (
            error instanceof LLMRateLimitError ||
            error instanceof LLMProviderError
          ) {
            lastError = error;
            continue;
          }
          throw error;
        }
      }

      throw lastError ?? new LLMProviderError("All LLM providers failed");
    },
  };
}

/** Providers from the shared free pool, in priority order. */
function buildDefaultProviders(): LLMProvider[] {
  const env = getEnv();
  const providers: LLMProvider[] = [];

  if (env.GEMINI_API_KEY) {
    providers.push(new GeminiProvider({ apiKey: env.GEMINI_API_KEY }));
  }
  if (env.GROQ_API_KEY) {
    providers.push(
      new OpenAICompatibleProvider({
        id: "groq",
        baseURL: GROQ_BASE_URL,
        apiKey: env.GROQ_API_KEY,
        model: GROQ_DEFAULT_MODEL,
      }),
    );
  }

  return providers;
}

/** The free pool: Gemini first, then Groq. Throws if neither key is set. */
export function getDefaultProvider(): LLMProvider {
  const providers = buildDefaultProviders();

  if (providers.length === 0) {
    throw new Error(
      "No default LLM provider configured: set GEMINI_API_KEY or GROQ_API_KEY",
    );
  }

  return providers.length === 1 ? providers[0] : createRouter(providers);
}

function buildUserProvider(
  row: typeof llmSettings.$inferSelect,
): LLMProvider | null {
  const apiKey = row.api_key_enc ? decrypt(row.api_key_enc) : undefined;
  const model = row.model ?? undefined;
  const baseURL = row.base_url ?? undefined;

  switch (row.provider) {
    case "gemini":
      return apiKey
        ? new GeminiProvider({ apiKey, model, baseURL })
        : null;

    case "anthropic":
      return apiKey
        ? new AnthropicProvider({ apiKey, model, baseURL })
        : null;

    case "openai":
      return apiKey
        ? new OpenAICompatibleProvider({
            id: "openai",
            baseURL: baseURL ?? OPENAI_BASE_URL,
            apiKey,
            model: model ?? DEFAULT_OPENAI_MODEL,
          })
        : null;

    case "groq":
      return apiKey
        ? new OpenAICompatibleProvider({
            id: "groq",
            baseURL: baseURL ?? GROQ_BASE_URL,
            apiKey,
            model: model ?? GROQ_DEFAULT_MODEL,
          })
        : null;

    case "openrouter":
      return apiKey
        ? new OpenAICompatibleProvider({
            id: "openrouter",
            baseURL: baseURL ?? OPENROUTER_BASE_URL,
            apiKey,
            model: model ?? "meta-llama/llama-3.1-8b-instruct",
          })
        : null;

    case "ollama":
      return new OpenAICompatibleProvider({
        id: "ollama",
        baseURL: baseURL ?? OLLAMA_BASE_URL,
        model: model ?? "llama3.1",
        // Ollama's OpenAI compatibility layer does not reliably accept
        // `response_format`; the prompt + validation retry handle JSON.
        jsonMode: false,
      });

    default:
      return null;
  }
}

function safeDefaultProviders(): LLMProvider[] {
  try {
    return buildDefaultProviders();
  } catch {
    // A user's own provider should still work if server env is incomplete.
    return [];
  }
}

/**
 * Resolve the provider for a user: their saved setting when present, with the
 * shared free pool appended as a fallback.
 */
export async function getProviderForUser(userId: string): Promise<LLMProvider> {
  const rows = await db
    .select()
    .from(llmSettings)
    .where(eq(llmSettings.user_id, userId))
    .limit(1);

  const row = rows[0];
  if (!row || row.provider === "default") {
    return getDefaultProvider();
  }

  const fallbacks = safeDefaultProviders();
  const primary = buildUserProvider(row);

  if (!primary) {
    if (fallbacks.length === 0) return getDefaultProvider();
    return fallbacks.length === 1 ? fallbacks[0] : createRouter(fallbacks);
  }

  if (fallbacks.length === 0) return primary;
  return createRouter([primary, ...fallbacks]);
}
