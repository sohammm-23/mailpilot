import { createHash } from "node:crypto";

import { and, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { llmCache } from "@/lib/db/schema";

/** Cache key for a semantic question: sha256(question). */
export function hashQuestion(question: string): string {
  return createHash("sha256").update(question, "utf8").digest("hex");
}

/**
 * Return the cached answer for (user, gmail message, question), or compute it
 * with `fn` and store it. Answers are scoped per user so one user's cache can
 * never leak into another's.
 */
export async function withCache<T>(
  userId: string,
  gmailId: string,
  question: string,
  fn: () => Promise<T>,
): Promise<T> {
  const questionHash = hashQuestion(question);

  const cached = await db
    .select()
    .from(llmCache)
    .where(
      and(
        eq(llmCache.user_id, userId),
        eq(llmCache.gmail_id, gmailId),
        eq(llmCache.question_hash, questionHash),
      ),
    )
    .limit(1);

  if (cached.length > 0) {
    return cached[0].answer as T;
  }

  const answer = await fn();

  await db
    .insert(llmCache)
    .values({
      user_id: userId,
      gmail_id: gmailId,
      question_hash: questionHash,
      answer,
    })
    .onConflictDoNothing();

  return answer;
}
