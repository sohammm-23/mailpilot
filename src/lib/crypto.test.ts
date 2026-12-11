import { randomBytes } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  decryptWithKey,
  encryptWithKey,
} from "@/lib/crypto";

const KEY = Buffer.from(
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  "hex",
);
const OTHER_KEY = Buffer.from(
  "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210",
  "hex",
);

describe("crypto", () => {
  it("roundtrips plaintext", () => {
    const plaintext = "refresh-token-abc123";
    const payload = encryptWithKey(KEY, plaintext);

    expect(payload.startsWith("v1:")).toBe(true);
    expect(payload.split(":")).toHaveLength(4);
    expect(decryptWithKey(KEY, payload)).toBe(plaintext);
  });

  it("roundtrips unicode and empty strings", () => {
    for (const plaintext of ["", "héllo wörld 🔐", "line\nbreaks\tand  spaces"]) {
      expect(decryptWithKey(KEY, encryptWithKey(KEY, plaintext))).toBe(
        plaintext,
      );
    }
  });

  it("uses a fresh IV per encryption", () => {
    const a = encryptWithKey(KEY, "same input");
    const b = encryptWithKey(KEY, "same input");

    expect(a).not.toBe(b);
    expect(decryptWithKey(KEY, a)).toBe("same input");
    expect(decryptWithKey(KEY, b)).toBe("same input");
  });

  it("detects tampering with the ciphertext", () => {
    const payload = encryptWithKey(KEY, "top secret");
    const [version, iv, tag, ciphertext] = payload.split(":");
    const tamperedBody = Buffer.from(ciphertext, "base64");
    tamperedBody[0] ^= 0x01;

    const tampered = [
      version,
      iv,
      tag,
      tamperedBody.toString("base64"),
    ].join(":");

    expect(() => decryptWithKey(KEY, tampered)).toThrow();
  });

  it("detects tampering with the auth tag", () => {
    const payload = encryptWithKey(KEY, "top secret");
    const [version, iv, tag, ciphertext] = payload.split(":");
    const tamperedTag = Buffer.from(tag, "base64");
    tamperedTag[0] ^= 0xff;

    const tampered = [
      version,
      iv,
      tamperedTag.toString("base64"),
      ciphertext,
    ].join(":");

    expect(() => decryptWithKey(KEY, tampered)).toThrow();
  });

  it("fails with the wrong key", () => {
    const payload = encryptWithKey(KEY, "top secret");
    expect(() => decryptWithKey(OTHER_KEY, payload)).toThrow();
  });

  it("rejects malformed payloads and bad keys", () => {
    expect(() => decryptWithKey(KEY, "not-a-payload")).toThrow(
      /Malformed ciphertext/,
    );
    expect(() => decryptWithKey(KEY, "v2:a:b:c")).toThrow(/version/i);
    expect(() => encryptWithKey(randomBytes(16), "x")).toThrow(/32-byte/);
    expect(() => decryptWithKey(Buffer.alloc(0), "v1:a:b:c")).toThrow(
      /32-byte/,
    );
  });
});
