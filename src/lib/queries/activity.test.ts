import { describe, expect, it } from "vitest";

import { ACTIVITY_PAGE_SIZE, listActivity } from "./activity";
import {
  collectSqlParams,
  createQueryDbMock,
  whereArgument,
} from "./test-support";

function makeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    gmailId: "gmail-1",
    action: "star",
    params: { action: { type: "star" } },
    reason: "matched from_contains; starred the email",
    status: "done" as const,
    error: null,
    createdAt: new Date("2026-01-01T10:00:00Z"),
    automationName: "Interview invites",
    workflowRunId: null,
    stepId: null,
    undoPayload: null,
    ...overrides,
  };
}

describe("listActivity", () => {
  it("maps joined rows to activity entries", async () => {
    const mock = createQueryDbMock([makeRow()]);

    const page = await listActivity(mock.db, "user-1");

    expect(page.page).toBe(0);
    expect(page.pageSize).toBe(ACTIVITY_PAGE_SIZE);
    expect(page.hasMore).toBe(false);
    expect(page.entries[0]).toMatchObject({
      id: "11111111-1111-4111-8111-111111111111",
      gmailId: "gmail-1",
      action: "star",
      status: "done",
      automationName: "Interview invites",
    });
  });

  it("scopes every page to the signed-in user", async () => {
    const mock = createQueryDbMock([]);

    await listActivity(mock.db, "user-1");

    expect(collectSqlParams(whereArgument(mock))).toContain("user-1");
  });

  it("exposes the v2 run/step link and whether an undo payload exists", async () => {
    const mock = createQueryDbMock([
      makeRow({
        workflowRunId: "run-1",
        stepId: "s2",
        undoPayload: { gmailId: "gmail-1" },
      }),
    ]);

    const page = await listActivity(mock.db, "user-1");

    expect(page.entries[0]).toMatchObject({
      workflowRunId: "run-1",
      stepId: "s2",
      hasUndoPayload: true,
    });
  });

  it("adds the status filter to the where clause", async () => {
    const mock = createQueryDbMock([]);

    await listActivity(mock.db, "user-1", { status: "failed" });

    const params = collectSqlParams(whereArgument(mock));
    expect(params).toContain("user-1");
    expect(params).toContain("failed");
  });

  it("fetches one extra row and reports hasMore", async () => {
    const mock = createQueryDbMock([
      makeRow(),
      makeRow({ id: "22222222-2222-4222-8222-222222222222" }),
      makeRow({ id: "33333333-3333-4333-8333-333333333333" }),
    ]);

    const page = await listActivity(mock.db, "user-1", { pageSize: 2 });

    expect(page.entries).toHaveLength(2);
    expect(page.hasMore).toBe(true);
    const limitCall = mock.calls.find((call) => call.method === "limit");
    expect(limitCall?.args[0]).toBe(3);
  });

  it("offsets pages by pageSize * page", async () => {
    const mock = createQueryDbMock([]);

    const page = await listActivity(mock.db, "user-1", {
      page: 2,
      pageSize: 50,
    });

    expect(page.page).toBe(2);
    const offsetCall = mock.calls.find((call) => call.method === "offset");
    expect(offsetCall?.args[0]).toBe(100);
  });

  it("normalises an invalid page number to the first page", async () => {
    const mock = createQueryDbMock([]);

    const page = await listActivity(mock.db, "user-1", { page: -3 });

    expect(page.page).toBe(0);
  });
});
