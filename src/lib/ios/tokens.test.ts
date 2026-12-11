import { describe, expect, it } from "vitest";

import {
  createToken,
  generateIosToken,
  hashIosToken,
  IOS_TOKEN_PREFIX,
  listTokens,
  revokeToken,
  verifyToken,
  type IosTokenRow,
  type IosTokenStore,
  type NewIosToken,
} from "./tokens";

type StoredRow = IosTokenRow & { tokenHash: string };

function publicRow(row: StoredRow): IosTokenRow {
  return {
    id: row.id,
    userId: row.userId,
    label: row.label,
    createdAt: row.createdAt,
    lastUsedAt: row.lastUsedAt,
    revokedAt: row.revokedAt,
  };
}

function memoryStore() {
  const rows: StoredRow[] = [];
  let nextId = 1;

  const store: IosTokenStore = {
    async insert(input: NewIosToken) {
      const row: StoredRow = {
        id: `token-${nextId++}`,
        userId: input.userId,
        label: input.label,
        createdAt: input.createdAt,
        lastUsedAt: null,
        revokedAt: null,
        tokenHash: input.tokenHash,
      };
      rows.push(row);
      return publicRow(row);
    },
    async findByHash(tokenHash) {
      const row = rows.find((candidate) => candidate.tokenHash === tokenHash);
      return row
        ? { id: row.id, userId: row.userId, revokedAt: row.revokedAt }
        : null;
    },
    async touchLastUsed(id, at) {
      const row = rows.find((candidate) => candidate.id === id);
      if (row) row.lastUsedAt = at;
    },
    async revoke(userId, id, at) {
      const row = rows.find(
        (candidate) =>
          candidate.id === id &&
          candidate.userId === userId &&
          !candidate.revokedAt,
      );
      if (!row) return false;
      row.revokedAt = at;
      return true;
    },
    async list(userId) {
      return rows
        .filter((candidate) => candidate.userId === userId)
        .map(publicRow);
    },
  };

  return { store, rows };
}

const NOW = new Date("2026-06-01T10:00:00.000Z");

describe("iOS tokens", () => {
  it("generates an mp_ios_ token from 32 random bytes (base64url)", () => {
    expect(generateIosToken()).toMatch(/^mp_ios_[A-Za-z0-9_-]{43}$/);
    expect(generateIosToken()).not.toBe(generateIosToken());
  });

  it("creates a token but stores only its sha256 hash", async () => {
    const { store, rows } = memoryStore();
    const { token, record } = await createToken(store, "user-1", " My iPhone ", {
      now: () => NOW,
    });

    expect(token.startsWith(IOS_TOKEN_PREFIX)).toBe(true);
    expect(record.label).toBe("My iPhone");
    expect(record.createdAt).toEqual(NOW);

    expect(rows).toHaveLength(1);
    expect(rows[0]?.tokenHash).toBe(hashIosToken(token));
    expect(rows[0]?.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    // The plaintext token never reaches storage.
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it("verifies a live token and updates last_used_at", async () => {
    const { store, rows } = memoryStore();
    const { token } = await createToken(store, "user-1", undefined, {
      now: () => NOW,
    });
    const usedAt = new Date("2026-06-02T09:30:00.000Z");

    const identity = await verifyToken(store, token, { now: () => usedAt });
    expect(identity).toMatchObject({ userId: "user-1" });
    expect(rows[0]?.lastUsedAt).toEqual(usedAt);
  });

  it("rejects unknown, malformed and revoked tokens", async () => {
    const { store } = memoryStore();
    const { token } = await createToken(store, "user-1", "phone");

    expect(await verifyToken(store, "not-a-token")).toBeNull();
    expect(await verifyToken(store, `${IOS_TOKEN_PREFIX}unknown`)).toBeNull();

    await revokeToken(store, "user-1", "token-1", NOW);
    expect(await verifyToken(store, token)).toBeNull();
  });

  it("only revokes the owner's tokens", async () => {
    const { store } = memoryStore();
    await createToken(store, "user-1", "phone");

    expect(await revokeToken(store, "user-2", "token-1", NOW)).toBe(false);
    expect(await revokeToken(store, "user-1", "token-1", NOW)).toBe(true);
    expect(await revokeToken(store, "user-1", "token-1", NOW)).toBe(false);
  });

  it("lists a user's tokens newest-first as returned by storage", async () => {
    const { store } = memoryStore();
    await createToken(store, "user-1", "a", { now: () => NOW });
    await createToken(store, "user-2", "b", { now: () => NOW });

    const tokens = await listTokens(store, "user-1");
    expect(tokens).toHaveLength(1);
    expect(tokens[0]?.label).toBe("a");
    expect(tokens[0]).not.toHaveProperty("tokenHash");
  });
});
