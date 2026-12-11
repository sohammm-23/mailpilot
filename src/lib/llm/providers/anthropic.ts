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

export const DEFAULT_ANTHROPIC_MODEL = "claude-haiku-5-5";
export const DEFAULT_ANTHROPIC_BASE_URL = "https://api.anthropic.com";
/** Required header value sent by the current official SDK (anthropic-sdk-typescript). */
export const ANTHROPIC_VERSION = "2026-10-21";

export type AnthropicProviderOptions = {
  id?: string;
  apiKey: string;
  model?: string;
  baseURL?: string;
  maxTokens?: number;
};

/**
 * Anthropic Messages API over plain fetch. There is no JSON mode, so the
 * system prompt asks for JSON only and the result is validated + retried.
 */
export class AnthropicProvider implements LLMProvider {
  readonly id: string;

  private readonly apiKey: string;
  private readonly model: string;
  private readonly baseURL: string;
  private readonly maxTokens: number;

  constructor(options: AnthropicProviderOptions) {
    this.id = options.id ?? "anthropic";
    this.apiKey = options.apiKey;
    this.model = options.model ?? DEFAULT_ANTHROPIC_MODEL;
    this.baseURL = (options.baseURL ?? DEFAULT_ANTHROPIC_BASE_URL).replace(
      /\/+$/,
      "",
    );
    this.maxTokens = options.maxTokens ?? 4096;
  }

  async generateJSON<T>(opts: {
    schema: ZodType<T>;
    messages: ChatMessage[];
    temperature?: number;
  }): Promise<T> {
    const text = await this.createMessage(opts.messages, opts.temperature);

    return parseJSONWithRetry(opts.schema, text, async (feedback) =>
      this.createMessage(
        [...opts.messages, { role: "user", content: feedback }],
        opts.temperature,
      ),
    );
  }

  private async createMessage(
    messages: ChatMessage[],
    temperature?: number,
  ): Promise<string> {
    const systemText = messages
      .filter((message) => message.role === "system")
      .map((message) => message.content)
      .join("\n\n");

    const body: Record<string, unknown> = {
      model: this.model,
      max_tokens: this.maxTokens,
      system: systemText
        ? `${systemText}\n\n${JSON_ONLY_INSTRUCTION}`
        : JSON_ONLY_INSTRUCTION,
      messages: toAnthropicMessages(messages),
    };
    // API version 2026-10-21 removed `temperature`/`top_p`/`top_k`; sending
    // any of them returns a 400 on every model. Accepted for interface
    // compatibility, intentionally never sent.
    void temperature;

    const response = await safeFetch(
      this.id,
      `${this.baseURL}/v1/messages`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          "x-api-key": this.apiKey,
          "anthropic-version": ANTHROPIC_VERSION,
        },
        body: JSON.stringify(body),
      },
      [this.apiKey],
    );

    await assertResponseOk(this.id, response, [this.apiKey]);
    const data = await readJsonResponse(this.id, response);
    return extractAnthropicText(this.id, data);
  }
}

type AnthropicMessage = { role: "user" | "assistant"; content: string };

/** Anthropic wants alternating turns; merge consecutive same-role messages. */
function toAnthropicMessages(messages: ChatMessage[]): AnthropicMessage[] {
  const result: AnthropicMessage[] = [];

  for (const message of messages) {
    if (message.role === "system") continue;

    const last = result[result.length - 1];
    if (last && last.role === message.role) {
      last.content = `${last.content}\n\n${message.content}`;
    } else {
      result.push({ role: message.role, content: message.content });
    }
  }

  return result;
}

function extractAnthropicText(providerId: string, data: unknown): string {
  if (!isRecord(data) || !Array.isArray(data.content)) {
    throw new LLMProviderError(
      `[${providerId}] response did not contain any content blocks`,
    );
  }

  const text = data.content
    .map((block) =>
      isRecord(block) && block.type === "text" && typeof block.text === "string"
        ? block.text
        : "",
    )
    .join("");

  if (text) return text;

  const stopReason =
    typeof data.stop_reason === "string" ? data.stop_reason : "no text returned";
  throw new LLMProviderError(
    `[${providerId}] response contained no text (${stopReason})`,
  );
}
