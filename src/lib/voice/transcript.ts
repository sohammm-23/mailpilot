/**
 * Transcript merging for the automation prompt.
 *
 * Dictation sends the *whole* current session text on every event: interim
 * updates replace the previous preview, and the final event replaces the last
 * interim. Both cases are "append this session text to the existing prompt",
 * so one helper covers them.
 */

export type MergedTranscript = {
  text: string;
  /** True when the result had to be cut at `maxLength`. */
  truncated: boolean;
};

export function mergeTranscript(
  existing: string,
  addition: string,
  maxLength: number,
): MergedTranscript {
  const limit = Math.max(0, Math.floor(maxLength));
  const base = existing.trimEnd();
  const extra = addition.trim();

  if (!extra) {
    return { text: base.slice(0, limit), truncated: base.length > limit };
  }

  const joined = base.length === 0 ? extra : `${base} ${extra}`;
  if (joined.length <= limit) {
    return { text: joined, truncated: false };
  }

  return { text: joined.slice(0, limit).trimEnd(), truncated: true };
}
