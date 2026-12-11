import { describe, expect, it } from "vitest";

import { automations } from "@/lib/db/schema";

import { getAutomation, listAutomations } from "./automations";
import {
  collectSqlParams,
  createQueryDbMock,
  whereArgument,
} from "./test-support";

const row: typeof automations.$inferSelect = {
  id: "11111111-1111-4111-8111-111111111111",
  user_id: "user-1",
  name: "Interview invites",
  source_text: "Star emails from recruiters about interviews",
  compiled_rule: {
    trigger: { type: "new_email" },
    conditions: { all: [] },
    actions: [{ type: "star" }],
  },
  mode: "suggest",
  enabled: true,
  trigger_type: null,
  version: 1,
  created_at: new Date("2026-01-01T10:00:00Z"),
  updated_at: new Date("2026-01-02T10:00:00Z"),
};

describe("listAutomations", () => {
  it("maps rows to camelCase records", async () => {
    const mock = createQueryDbMock([row]);

    const result = await listAutomations(mock.db, "user-1");

    expect(result).toEqual([
      {
        id: row.id,
        name: "Interview invites",
        sourceText: row.source_text,
        compiledRule: row.compiled_rule,
        triggerType: null,
        version: 1,
        mode: "suggest",
        enabled: true,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      },
    ]);
  });

  it("scopes the query to the signed-in user and orders newest first", async () => {
    const mock = createQueryDbMock([]);

    await listAutomations(mock.db, "user-1");

    expect(collectSqlParams(whereArgument(mock))).toContain("user-1");
    expect(mock.calls.some((call) => call.method === "orderBy")).toBe(true);
  });

  it("returns an empty list when the user has no automations", async () => {
    const mock = createQueryDbMock([]);

    await expect(listAutomations(mock.db, "user-1")).resolves.toEqual([]);
  });
});

describe("getAutomation", () => {
  it("requires both the id and the owner", async () => {
    const mock = createQueryDbMock([row]);

    const result = await getAutomation(mock.db, "user-1", row.id);

    expect(result?.id).toBe(row.id);
    expect(collectSqlParams(whereArgument(mock))).toEqual([
      "user-1",
      row.id,
    ]);
  });

  it("returns null when the row is not owned by the user", async () => {
    const mock = createQueryDbMock([]);

    await expect(
      getAutomation(mock.db, "user-1", row.id),
    ).resolves.toBeNull();
  });
});
