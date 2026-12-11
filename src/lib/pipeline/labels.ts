import type { gmail_v1 } from "googleapis";

import type { EmailFacts } from "@/lib/email/types";

const USER_ID = "me";

/**
 * Gmail label lookup, built once per job run. Automations store label *names*
 * (e.g. "Finance") while `EmailFacts.labelIds` holds Gmail label *ids*
 * (e.g. "Label_42"), so rule evaluation needs both directions.
 */
export type LabelIndex = {
  /** Gmail label id -> display name. */
  nameById: Map<string, string>;
  /** Lower-cased display name -> Gmail label id. */
  idByName: Map<string, string>;
};

export const EMPTY_LABEL_INDEX: LabelIndex = {
  nameById: new Map(),
  idByName: new Map(),
};

/**
 * `users.labels.list` for the signed-in user. System labels are included, which
 * is what makes conditions like `has_label INBOX` / `IMPORTANT` work.
 */
export async function fetchLabelIndex(
  gmail: gmail_v1.Gmail,
): Promise<LabelIndex> {
  const res = await gmail.users.labels.list({ userId: USER_ID });
  const nameById = new Map<string, string>();
  const idByName = new Map<string, string>();

  for (const label of res.data.labels ?? []) {
    if (!label.id || !label.name) continue;
    nameById.set(label.id, label.name);
    idByName.set(label.name.trim().toLowerCase(), label.id);
  }

  return { nameById, idByName };
}

/**
 * Return evaluation-only `EmailFacts` whose `labelIds` also contain the display
 * names of the message's labels. The engine's `has_label` check compares
 * case-insensitively against these strings, so a rule that stores a label name
 * matches without changing the engine (or the persisted undo baseline).
 *
 * Callers must keep using the original facts for action execution/logging.
 */
export function withLabelNames(
  email: EmailFacts,
  index: LabelIndex,
): EmailFacts {
  const labelIds = [...email.labelIds];
  const has = (value: string) =>
    labelIds.some((label) => label.toLowerCase() === value.toLowerCase());

  for (const id of email.labelIds) {
    const name = index.nameById.get(id);
    if (name && !has(name)) labelIds.push(name);
  }

  return { ...email, labelIds };
}
