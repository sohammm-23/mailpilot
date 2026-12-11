/**
 * Shared contract between Gmail sync (producer) and the rule engine (consumer).
 * Owned by the orchestrator — do not change the shape without coordinating.
 */
export type EmailFacts = {
  gmailId: string;
  threadId: string;
  /** Raw From header, e.g. `"Jane Doe" <jane@acme.com>` */
  from: string;
  /** Lower-cased bare address parsed from `from`, e.g. `jane@acme.com` */
  fromAddress: string;
  to: string;
  subject: string;
  snippet: string;
  /**
   * Plain-text body, truncated to ~4000 chars. Held in memory only for
   * evaluation — NEVER persisted to the database.
   */
  bodyText: string;
  labelIds: string[];
  hasAttachment: boolean;
  receivedAt: Date;
};
