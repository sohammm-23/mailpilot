import {
  createSemanticAnswerer,
  type SemanticAnswerer,
} from "@/lib/engine";
import { withCache } from "@/lib/llm/cache";
import type { LLMProvider } from "@/lib/llm/types";

/**
 * Cache adapter for one semantic answer. The default writes to `llm_cache`
 * through `withCache`; tests pass a pass-through so they never touch the DB.
 */
export type AnswerCache = (
  userId: string,
  gmailId: string,
  question: string,
  compute: () => Promise<boolean>,
) => Promise<boolean>;

/**
 * Production semantic answerer: one LLM call per email (all unresolved
 * questions batched together) with per-(user, gmail id, question) caching.
 *
 * `withCache` is applied question by question, but every miss resolves from a
 * single shared batch promise, so an email never causes more than one LLM call.
 */
export function createCachedSemanticAnswerer(
  userId: string,
  llm: LLMProvider,
  cache: AnswerCache = withCache,
): SemanticAnswerer {
  const base = createSemanticAnswerer(llm);

  return async (email, questions) => {
    const unique = [
      ...new Set(questions.filter((question) => question.trim().length > 0)),
    ];
    if (unique.length === 0) return {};

    let batch: Promise<Record<string, boolean>> | null = null;
    const getBatch = (): Promise<Record<string, boolean>> => {
      batch ??= base(email, unique);
      return batch;
    };

    const answers: Record<string, boolean> = {};
    for (const question of unique) {
      answers[question] = await cache(
        userId,
        email.gmailId,
        question,
        async () => (await getBatch())[question] === true,
      );
    }
    return answers;
  };
}
