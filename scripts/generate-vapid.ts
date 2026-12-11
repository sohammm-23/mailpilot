/**
 * Generate the VAPID key pair used for Web Push and append it to `.env.local`.
 *
 *   npx tsx scripts/generate-vapid.ts
 *
 * Only keys that are missing (or empty) are appended, so running this twice is
 * safe. The private key is never printed.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { generateVAPIDKeys } from "web-push";

const ENV_PATH = ".env.local";

const KEYS = [
  "PUSH_VAPID_PUBLIC_KEY",
  "PUSH_VAPID_PRIVATE_KEY",
  "PUSH_VAPID_SUBJECT",
] as const;

const DEFAULT_SUBJECT = "mailto:noreply@mailpilot.local";

function hasValue(contents: string, key: string): boolean {
  const pattern = new RegExp(`^${key}=(.+)$`, "m");
  const match = contents.match(pattern);
  return match !== null && match[1].trim() !== "";
}

function main(): void {
  const existing = existsSync(ENV_PATH) ? readFileSync(ENV_PATH, "utf8") : "";
  const missing = KEYS.filter((key) => !hasValue(existing, key));

  if (missing.length === 0) {
    console.log("VAPID keys already present in .env.local — nothing to do.");
    return;
  }

  const { publicKey, privateKey } = generateVAPIDKeys();
  const subject =
    process.env.PUSH_VAPID_SUBJECT ??
    (/^https:\/\//.test(process.env.BETTER_AUTH_URL ?? "")
      ? (process.env.BETTER_AUTH_URL as string)
      : DEFAULT_SUBJECT);

  const values: Record<(typeof KEYS)[number], string> = {
    PUSH_VAPID_PUBLIC_KEY: publicKey,
    PUSH_VAPID_PRIVATE_KEY: privateKey,
    PUSH_VAPID_SUBJECT: subject,
  };

  const prefix =
    existing.length > 0 && !existing.endsWith("\n") ? `${existing}\n` : existing;
  const block =
    missing.map((key) => `${key}=${values[key]}`).join("\n") + "\n";
  writeFileSync(ENV_PATH, `${prefix}${block}`, { mode: 0o600 });

  // Never print the values themselves (the private key must stay secret).
  console.log(`VAPID keys written to ${ENV_PATH}`);
}

main();
