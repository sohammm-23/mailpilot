import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import { getEnv } from "@/lib/env";

const ALGORITHM = "aes-256-gcm";
const VERSION = "v1";
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

function assertKey(key: Buffer): void {
  if (!Buffer.isBuffer(key) || key.length !== KEY_BYTES) {
    throw new Error(
      `Encryption key must be a ${KEY_BYTES}-byte Buffer (got ${key?.length ?? "none"} bytes)`,
    );
  }
}

/** Encrypt with an explicit 32-byte key. Output: `v1:<iv b64>:<tag b64>:<ciphertext b64>`. */
export function encryptWithKey(key: Buffer, plaintext: string): string {
  assertKey(key);

  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv, {
    authTagLength: TAG_BYTES,
  });
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();

  return [
    VERSION,
    iv.toString("base64"),
    tag.toString("base64"),
    ciphertext.toString("base64"),
  ].join(":");
}

/** Decrypt a payload produced by `encryptWithKey`. Throws on tampering or wrong key. */
export function decryptWithKey(key: Buffer, payload: string): string {
  assertKey(key);

  const parts = payload.split(":");
  if (parts.length !== 4) {
    throw new Error("Malformed ciphertext payload");
  }

  const [version, ivB64, tagB64, ciphertextB64] = parts;
  if (version !== VERSION) {
    throw new Error(`Unsupported ciphertext version: ${version}`);
  }

  const iv = Buffer.from(ivB64, "base64");
  const tag = Buffer.from(tagB64, "base64");
  const ciphertext = Buffer.from(ciphertextB64, "base64");

  if (iv.length !== IV_BYTES) throw new Error("Malformed IV");
  if (tag.length !== TAG_BYTES) throw new Error("Malformed auth tag");

  const decipher = createDecipheriv(ALGORITHM, key, iv, {
    authTagLength: TAG_BYTES,
  });
  decipher.setAuthTag(tag);

  const plaintext = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);

  return plaintext.toString("utf8");
}

/** Encrypt using the server `ENCRYPTION_KEY`. */
export function encrypt(plaintext: string): string {
  return encryptWithKey(getEnv().ENCRYPTION_KEY, plaintext);
}

/** Decrypt using the server `ENCRYPTION_KEY`. */
export function decrypt(payload: string): string {
  return decryptWithKey(getEnv().ENCRYPTION_KEY, payload);
}
