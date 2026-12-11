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

/**
 * Current Gemini Flash-Lite model id. The model is configurable per instance
 * (users can store their own); this is only the default for the free pool.
 * Confirmed by the Gemini API docs (model overview / deprecation notes,
 * "use our latest models: 3.5 Flash-Lite or 3.8 Flash").
 */
export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
export const DEFAULT_GEMINI_BASE_URL =
  "https://generativelanguage.googleapis.com";

export type GeminiProviderOptions = {
  id?: string;
  apiKey: string;
  model?: string;
  baseURL?: string;
};

/**
 * Google Gemini via the REST `generateContent` endpoint.
 * JSON mode is requested with `generationConfig.responseMimeType`.
 */
export class GeminiProvider implements LLMProvider {
  readonly id: string;

  private readonly apiKey: string;
  private readonly model: string;
  private readonly baseURL: string;

  constructor(options: GeminiProviderOptions) {
    this.id = options.id ?? "gemini";
    this.apiKey = options.apiKey;
    const model = options.model ?? DEFAULT_GEMINI_MODEL;
    // Accept both "gemini-3.5-flash-lite" and "models/gemini-3.5-flash-lite".
    this.model = model.startsWith("models/")
      ? model.slice("models/".length)
      : model;
    this.baseURL = (options.baseURL ?? DEFAULT_GEMINI_BASE_URL).replace(
      /\/+$/,
      "",
    );
  }

  async generateJSON<T>(opts: {
    schema: ZodType<T>;
    messages: ChatMessage[];
    temperature?: number;
  }): Promise<T> {
    const text = await this.generateContent(opts.messages);

    return parseJSONWithRetry(opts.schema, text, async (feedback) =>
      this.generateContent([
        ...opts.messages,
        { role: "user", content: feedback },
      ]),
    );
  }

  private async generateContent(messages: ChatMessage[]): Promise<string> {
    // Gemini 3.x ignores (and eventually rejects) temperature, so it is not
    // forwarded. Determinism comes from the system instruction instead.
    const body: Record<string, unknown> = {
      contents: toGeminiContents(messages),
      generationConfig: { responseMimeType: "application/json" },
    };

    const systemText = messages
      .filter((message) => message.role === "system")
      .map((message) => message.content)
      .join("\n\n");
    body.systemInstruction = {
      parts: [
        {
          text: systemText
            ? `${systemText}\n\n${JSON_ONLY_INSTRUCTION}`
            : JSON_ONLY_INSTRUCTION,
        },
      ],
    };

    const url = `${this.baseURL}/v1beta/models/${encodeURIComponent(this.model)}:generateContent`;

    const response = await safeFetch(
      this.id,
      url,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          "x-goog-api-key": this.apiKey,
        },
        body: JSON.stringify(body),
      },
      [this.apiKey],
    );

    await assertResponseOk(this.id, response, [this.apiKey]);
    const data = await readJsonResponse(this.id, response);
    return extractGeminiText(this.id, data);
  }
}

type GeminiPart = { text?: unknown };

function toGeminiContents(messages: ChatMessage[]): Array<{
  role: "user" | "model";
  parts: Array<{ text: string }>;
}> {
  const contents: Array<{
    role: "user" | "model";
    parts: Array<{ text: string }>;
  }> = [];

  for (const message of messages) {
    if (message.role === "system") continue;
    const role = message.role === "assistant" ? "model" : "user";
    const last = contents[contents.length - 1];
    if (last && last.role === role) {
      last.parts.push({ text: message.content });
    } else {
      contents.push({ role, parts: [{ text: message.content }] });
    }
  }

  return contents;
}

function extractGeminiText(providerId: string, data: unknown): string {
  if (!isRecord(data) || !Array.isArray(data.candidates)) {
    throw new LLMProviderError(
      `[${providerId}] response did not contain any candidates`,
    );
  }

  const candidate = data.candidates[0];
  if (!isRecord(candidate)) {
    throw new LLMProviderError(
      `[${providerId}] response did not contain a candidate`,
    );
  }

  const content = candidate.content;
  if (isRecord(content) && Array.isArray(content.parts)) {
    const text = (content.parts as GeminiPart[])
      .map((part) => (isRecord(part) && typeof part.text === "string" ? part.text : ""))
      .join("");
    if (text) return text;
  }

  const blocked = isRecord(data.promptFeedback)
    ? data.promptFeedback.blockReason
    : undefined;
  const reason =
    typeof candidate.finishReason === "string"
      ? candidate.finishReason
      : typeof blocked === "string"
        ? blocked
        : "no text returned";

  throw new LLMProviderError(
    `[${providerId}] response contained no text (${reason})`,
  );
}
