import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { encrypt } from "@/lib/crypto";
import { resetEnvCache } from "@/lib/env";

const { createdClients, dbState } = vi.hoisted(() => {
  type Client = {
    options: { clientId: string; clientSecret: string };
    credentials: Record<string, unknown>;
    setCredentials: (credentials: Record<string, unknown>) => void;
  };

  return {
    createdClients: [] as Client[],
    dbState: {
      rows: [] as Array<Record<string, unknown>>,
      select: vi.fn(),
    },
  };
});

vi.mock("googleapis", () => {
  class FakeOAuth2Client {
    credentials: Record<string, unknown> = {};

    constructor(readonly options: { clientId: string; clientSecret: string }) {}

    setCredentials(credentials: Record<string, unknown>) {
      this.credentials = credentials;
    }
  }

  return {
    google: {
      auth: {
        OAuth2: class extends FakeOAuth2Client {
          constructor(options: { clientId: string; clientSecret: string }) {
            super(options);
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            createdClients.push(this as any);
          }
        },
      },
    },
  };
});

vi.mock("@/lib/db", () => {
  const chain = {
    from: vi.fn(() => chain),
    where: vi.fn(() => chain),
    orderBy: vi.fn(() => chain),
    limit: vi.fn(async () => dbState.rows),
  };

  return {
    db: {
      select: vi.fn((...args: unknown[]) => {
        dbState.select(...args);
        return chain;
      }),
    },
  };
});

import {
  buildOAuthClient,
  getGoogleClientForUser,
  GoogleNotConnectedError,
} from "@/lib/google/oauth";

const ENCRYPTION_KEY = "a".repeat(64);

beforeEach(() => {
  vi.stubEnv("GOOGLE_CLIENT_ID", "test-client-id");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "test-client-secret");
  vi.stubEnv("DATABASE_URL", "postgres://localhost:5432/mailpilot_test");
  vi.stubEnv("BETTER_AUTH_SECRET", "b".repeat(32));
  vi.stubEnv("ENCRYPTION_KEY", ENCRYPTION_KEY);
  resetEnvCache();

  createdClients.length = 0;
  dbState.rows.length = 0;
  dbState.select.mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
  resetEnvCache();
});

describe("buildOAuthClient", () => {
  it("builds a client with the configured credentials and refresh token", () => {
    const client = buildOAuthClient("refresh-token-123");

    expect(createdClients).toHaveLength(1);
    expect(client).toBe(createdClients[0]);
    expect(createdClients[0].options).toEqual({
      clientId: "test-client-id",
      clientSecret: "test-client-secret",
    });
    expect(createdClients[0].credentials).toEqual({
      refresh_token: "refresh-token-123",
    });
  });

  it("throws a helpful error when Google credentials are missing", () => {
    vi.stubEnv("GOOGLE_CLIENT_ID", "");
    resetEnvCache();

    expect(() => buildOAuthClient("refresh-token-123")).toThrow(
      /GOOGLE_CLIENT_ID/,
    );
  });
});

describe("getGoogleClientForUser", () => {
  it("throws GoogleNotConnectedError when the user has no Google account", async () => {
    await expect(getGoogleClientForUser("user-1")).rejects.toBeInstanceOf(
      GoogleNotConnectedError,
    );

    await expect(getGoogleClientForUser("user-1")).rejects.toMatchObject({
      code: "GOOGLE_NOT_CONNECTED",
      userId: "user-1",
    });
  });

  it("decrypts the stored refresh token and returns a client", async () => {
    dbState.rows.push({ refreshTokenEnc: encrypt("decrypted-refresh-token") });

    const client = await getGoogleClientForUser("user-1");

    expect(client).toBe(createdClients[0]);
    expect(createdClients[0].credentials).toEqual({
      refresh_token: "decrypted-refresh-token",
    });
    expect(dbState.select).toHaveBeenCalledTimes(1);
  });

  it("rejects when the stored ciphertext cannot be decrypted", async () => {
    dbState.rows.push({ refreshTokenEnc: "v1:not:valid:ciphertext" });

    await expect(getGoogleClientForUser("user-1")).rejects.toThrow(
      /Failed to decrypt/,
    );
  });
});
