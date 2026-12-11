/**
 * iPhone Shortcuts webhook tokens.
 *
 * A token is shown to the user exactly once (`mp_ios_` + 32 random bytes,
 * base64url). Only its SHA-256 hex digest is stored, so a database leak does
 * not reveal working tokens. Lookup is by hash, which also makes comparison
 * constant-time in practice — there is no plaintext value to compare.
 */
import { createHash, randomBytes } from "node:crypto";

import { and, desc, eq, isNull } from "drizzle-orm";

import type { Database } from "@/lib/db";
import { iosTokens } from "@/lib/db/schema";

export const IOS_TOKEN_PREFIX = "mp_ios_";
const TOKEN_BYTES = 32;
const MAX_LABEL_LENGTH = 80;

export type IosTokenRow = {
  id: string;
  userId: string;
  label: string | null;
  createdAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
};

export type IosTokenIdentity = {
  id: string;
  userId: string;
  revokedAt: Date | null;
};

export type NewIosToken = {
  userId: string;
  tokenHash: string;
  label: string | null;
  createdAt: Date;
};

/** Storage boundary: the webhook and server actions depend on this, not Drizzle. */
export type IosTokenStore = {
  insert(input: NewIosToken): Promise<IosTokenRow>;
  findByHash(tokenHash: string): Promise<IosTokenIdentity | null>;
  touchLastUsed(id: string, at: Date): Promise<void>;
  revoke(userId: string, id: string, at: Date): Promise<boolean>;
  list(userId: string): Promise<IosTokenRow[]>;
};

export function createDrizzleIosTokenStore(database: Database): IosTokenStore {
  return {
    async insert(input) {
      const [row] = await database
        .insert(iosTokens)
        .values({
          user_id: input.userId,
          token_hash: input.tokenHash,
          label: input.label,
          created_at: input.createdAt,
        })
        .returning({
          id: iosTokens.id,
          userId: iosTokens.user_id,
          label: iosTokens.label,
          createdAt: iosTokens.created_at,
          lastUsedAt: iosTokens.last_used_at,
          revokedAt: iosTokens.revoked_at,
        });

      if (!row) throw new Error("Failed to save the iPhone token");
      return row;
    },

    async findByHash(tokenHash) {
      const [row] = await database
        .select({
          id: iosTokens.id,
          userId: iosTokens.user_id,
          revokedAt: iosTokens.revoked_at,
        })
        .from(iosTokens)
        .where(eq(iosTokens.token_hash, tokenHash))
        .limit(1);
      return row ?? null;
    },

    async touchLastUsed(id, at) {
      await database
        .update(iosTokens)
        .set({ last_used_at: at })
        .where(eq(iosTokens.id, id));
    },

    async revoke(userId, id, at) {
      const rows = await database
        .update(iosTokens)
        .set({ revoked_at: at })
        .where(
          and(
            eq(iosTokens.id, id),
            eq(iosTokens.user_id, userId),
            isNull(iosTokens.revoked_at),
          ),
        )
        .returning({ id: iosTokens.id });
      return rows.length > 0;
    },

    async list(userId) {
      return database
        .select({
          id: iosTokens.id,
          userId: iosTokens.user_id,
          label: iosTokens.label,
          createdAt: iosTokens.created_at,
          lastUsedAt: iosTokens.last_used_at,
          revokedAt: iosTokens.revoked_at,
        })
        .from(iosTokens)
        .where(eq(iosTokens.user_id, userId))
        .orderBy(desc(iosTokens.created_at));
    },
  };
}

export function hashIosToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Generate a new plaintext token. The caller must show it once and discard it. */
export function generateIosToken(): string {
  return `${IOS_TOKEN_PREFIX}${randomBytes(TOKEN_BYTES).toString("base64url")}`;
}

export type CreateTokenDeps = {
  generateToken?(): string;
  now?(): Date;
};

/**
 * Create a token for a user. Returns the plaintext value exactly once; the
 * store only ever receives its hash.
 */
export async function createToken(
  store: IosTokenStore,
  userId: string,
  label: string | undefined,
  deps: CreateTokenDeps = {},
): Promise<{ token: string; record: IosTokenRow }> {
  if (!userId.trim()) throw new Error("A user id is required");
  const trimmedLabel = label?.trim().slice(0, MAX_LABEL_LENGTH) || null;
  const token = (deps.generateToken ?? generateIosToken)();
  if (!token.startsWith(IOS_TOKEN_PREFIX) || token.length <= IOS_TOKEN_PREFIX.length) {
    throw new Error(`iPhone tokens must start with "${IOS_TOKEN_PREFIX}"`);
  }

  const record = await store.insert({
    userId,
    tokenHash: hashIosToken(token),
    label: trimmedLabel,
    createdAt: (deps.now ?? (() => new Date()))(),
  });

  return { token, record };
}

export type VerifyTokenDeps = {
  now?(): Date;
};

/**
 * Resolve a bearer token to its owner. Returns null when the token is unknown,
 * malformed or revoked. A successful verification updates `last_used_at`.
 */
export async function verifyToken(
  store: IosTokenStore,
  token: string,
  deps: VerifyTokenDeps = {},
): Promise<IosTokenIdentity | null> {
  if (!token.startsWith(IOS_TOKEN_PREFIX)) return null;
  const tokenHash = hashIosToken(token);

  const identity = await store.findByHash(tokenHash);
  if (!identity || identity.revokedAt) return null;

  await store.touchLastUsed(identity.id, (deps.now ?? (() => new Date()))());
  return identity;
}

/** Revoke one of the user's tokens. Returns false when it does not exist. */
export async function revokeToken(
  store: IosTokenStore,
  userId: string,
  id: string,
  now: Date = new Date(),
): Promise<boolean> {
  return store.revoke(userId, id, now);
}

export async function listTokens(
  store: IosTokenStore,
  userId: string,
): Promise<IosTokenRow[]> {
  return store.list(userId);
}
