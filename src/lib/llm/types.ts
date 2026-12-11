export type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export interface LLMProvider {
  id: string;
  generateJSON<T>(opts: {
    schema: import("zod").ZodType<T>;
    messages: ChatMessage[];
    temperature?: number;
  }): Promise<T>;
}

export class LLMRateLimitError extends Error {}

export class LLMProviderError extends Error {}
