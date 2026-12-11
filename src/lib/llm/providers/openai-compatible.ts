import type { ZodType } from "zod";

import {
  assertResponseOk,
  isRecord,
  readJsonResponse,
  safeFetch,
} from "@/lib/llm/errors";
import {
  JSON_ONLY_INSTRUCTION,
  parseJSONWithRetry,
} from "@/lib/llm/json";
import {
  LLMProviderError,
  type ChatMessage,
  type LLMProvider,
} from "@/lib/llm/types";

export const DEFAULT_OPENAI_MODEL = "gpt-4o-mini";

export type OpenAICompatibleProviderOptions = {
  id: string;
  baseURL: string;
  apiKey?: string;
  model: string;
  extraHeaders?: Record<string, string>;
  /**
   * Send `response_format: { type: "json_object" }`. Supported by OpenAI, Groq,
   * OpenRouter and recent Ollama builds; disable it for gateways that reject
   * the field (the schema validation + retry still guarantees JSON).
   */
  jsonMode?: boolean;
};

/**
 * Provider for any OpenAI-compatible Chat Completions endpoint:
 * OpenAI, Groq, OpenRouter, Ollama's `/v1` compatibility layer, etc.
 */
export class OpenAICompatibleProvider implements LLMProvider {
  readonly id: string;

  private readonly endpoint: string;
  private readonly apiKey?: string;
  private readonly model: string;
  private readonly extraHeaders: Record<string, string>;
  private readonly jsonMode: boolean;

  constructor(options: OpenAICompatibleProviderOptions) {
    this.id = options.id;
    this.endpoint = `${options.baseURL.replace(/\/+$/, "")}/chat/completions`;
    this.apiKey = options.apiKey;
    this.model = options.model;
    this.extraHeaders = options.extraHeaders ?? {};
    this.jsonMode = options.jsonMode ?? true;
  }

  async generateJSON<T>(opts: {
    schema: ZodType<T>;
    messages: ChatMessage[];
    temperature?: number;
  }): Promise<T> {
    const messages = withJsonInstruction(opts.messages);
    const text = await this.complete(messages, opts.temperature);

    return parseJSONWithRetry(opts.schema, text, async (feedback) =>
      this.complete(
        [...messages, { role: "user", content: feedback }],
        opts.temperature,
      ),
    );
  }

  private async complete(
    messages: ChatMessage[],
    temperature?: number,
  ): Promise<string> {
    const body: Record<string, unknown> = {
      model: this.model,
      messages,
    };
    if (temperature !== undefined) body.temperature = temperature;
    if (this.jsonMode) body.response_format = { type: "json_object" };

    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json",
      ...this.extraHeaders,
    };
    if (this.apiKey) headers.authorization = `Bearer ${this.apiKey}`;

    const response = await safeFetch(
      this.id,
      this.endpoint,
      {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      },
      [this.apiKey],
    );

    await assertResponseOk(this.id, response, [this.apiKey]);
    const data = await readJsonResponse(this.id, response);
    return extractChatCompletionText(this.id, data);
  }
}

/** Ensure the model is told to return JSON (OpenAI's JSON mode requires it). */
function withJsonInstruction(messages: ChatMessage[]): ChatMessage[] {
  if (messages.some((message) => message.role === "system")) return messages;
  return [{ role: "system", content: JSON_ONLY_INSTRUCTION }, ...messages];
}

function extractChatCompletionText(providerId: string, data: unknown): string {
  if (!isRecord(data) || !Array.isArray(data.choices) || data.choices.length === 0) {
    throw new LLMProviderError(
      `[${providerId}] response did not contain any choices`,
    );
  }

  const first = data.choices[0];
  if (!isRecord(first) || !isRecord(first.message)) {
    throw new LLMProviderError(
      `[${providerId}] response did not contain a message`,
    );
  }

  const { content } = first.message;
  if (typeof content === "string") return content;

  if (Array.isArray(content)) {
    const text = content
      .map((part) =>
        isRecord(part) && typeof part.text === "string" ? part.text : "",
      )
      .join("");
    if (text) return text;
  }

  throw new LLMProviderError(`[${providerId}] response message was empty`);
}
