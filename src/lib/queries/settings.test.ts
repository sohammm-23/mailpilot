import { describe, expect, it } from "vitest";

import { getGoogleAccount, getLlmSettings } from "./settings";
import {
  collectSqlParams,
  createQueryDbMock,
  whereArgument,
} from "./test-support";

describe("getLlmSettings", () => {
  it("reduces the stored key to a boolean and never returns the ciphertext", async () => {
    const mock = createQueryDbMock([
      {
        provider: "openai",
        model: "gpt-4.1-mini",
        baseUrl: null,
        apiKeyEnc: "v1:iv:tag:ciphertext",
        updatedAt: new Date("2026-01-01T10:00:00Z"),
      },
    ]);

    const result = await getLlmSettings(mock.db, "user-1");

    expect(result).toMatchObject({
      provider: "openai",
      model: "gpt-4.1-mini",
      hasApiKey: true,
    });
    expect(result).not.toHaveProperty("apiKeyEnc");
    expect(JSON.stringify(result)).not.toContain("ciphertext");
  });

  it("reports no key when the encrypted column is empty", async () => {
    const mock = createQueryDbMock([
      {
        provider: "default",
        model: null,
        baseUrl: null,
        apiKeyEnc: null,
        updatedAt: new Date("2026-01-01T10:00:00Z"),
      },
    ]);

    await expect(getLlmSettings(mock.db, "user-1")).resolves.toMatchObject({
      provider: "default",
      hasApiKey: false,
    });
  });

  it("returns null when the user has no settings row", async () => {
    const mock = createQueryDbMock([]);

    await expect(getLlmSettings(mock.db, "user-1")).resolves.toBeNull();
  });

  it("scopes the lookup to the signed-in user", async () => {
    const mock = createQueryDbMock([]);

    await getLlmSettings(mock.db, "user-1");

    expect(collectSqlParams(whereArgument(mock))).toContain("user-1");
  });
});

describe("getGoogleAccount", () => {
  it("returns the connected email and last sync time", async () => {
    const lastSyncedAt = new Date("2026-01-01T10:00:00Z");
    const mock = createQueryDbMock([
      { email: "person@example.com", lastSyncedAt },
    ]);

    await expect(getGoogleAccount(mock.db, "user-1")).resolves.toEqual({
      email: "person@example.com",
      lastSyncedAt,
    });
  });

  it("returns null when Google is not connected", async () => {
    const mock = createQueryDbMock([]);

    await expect(getGoogleAccount(mock.db, "user-1")).resolves.toBeNull();
  });

  it("scopes the lookup to the signed-in user", async () => {
    const mock = createQueryDbMock([]);

    await getGoogleAccount(mock.db, "user-1");

    expect(collectSqlParams(whereArgument(mock))).toContain("user-1");
  });
});
