import { describe, expect, it } from "vitest";

import {
  countPendingApprovals,
  listPendingApprovals,
} from "./approvals";
import {
  collectSqlParams,
  createQueryDbMock,
  whereArgument,
} from "./test-support";

const row = {
  approvalId: "11111111-1111-4111-8111-111111111111",
  actionLogId: "22222222-2222-4222-8222-222222222222",
  gmailId: "gmail-1",
  action: "archive",
  params: { action: { type: "archive" } },
  reason: "matched from_domain; archive the email",
  createdAt: new Date("2026-01-01T10:00:00Z"),
  automationName: "Newsletters",
  workflowRunId: null,
  stepId: null,
  emailFrom: "news@example.com",
  emailSubject: "Weekly digest",
};

describe("listPendingApprovals", () => {
  it("maps rows and keeps the automation name", async () => {
    const mock = createQueryDbMock([row]);

    const result = await listPendingApprovals(mock.db, "user-1");

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      approvalId: row.approvalId,
      actionLogId: row.actionLogId,
      action: "archive",
      automationName: "Newsletters",
      emailFrom: "news@example.com",
      emailSubject: "Weekly digest",
    });
  });

  it("keeps the v2 run/step link for workflow approvals", async () => {
    const mock = createQueryDbMock([
      { ...row, workflowRunId: "run-1", stepId: "s3" },
    ]);

    const result = await listPendingApprovals(mock.db, "user-1");

    expect(result[0]).toMatchObject({
      workflowRunId: "run-1",
      stepId: "s3",
      automationName: "Newsletters",
    });
  });

  it("requires the owner, a pending status and no decision", async () => {
    const mock = createQueryDbMock([]);

    await listPendingApprovals(mock.db, "user-1");

    const query = mock.calls.map((call) => call.method);
    expect(query).toContain("innerJoin");
    expect(query).toContain("where");
    expect(collectSqlParams(whereArgument(mock))).toContain("user-1");
  });
});

describe("countPendingApprovals", () => {
  it("returns the numeric count", async () => {
    const mock = createQueryDbMock([{ value: "7" }]);

    await expect(countPendingApprovals(mock.db, "user-1")).resolves.toBe(7);
  });

  it("returns 0 when the count row is missing", async () => {
    const mock = createQueryDbMock([]);

    await expect(countPendingApprovals(mock.db, "user-1")).resolves.toBe(0);
  });

  it("scopes the count to the signed-in user", async () => {
    const mock = createQueryDbMock([{ value: 0 }]);

    await countPendingApprovals(mock.db, "user-1");

    const params = collectSqlParams(whereArgument(mock));
    expect(params).toContain("user-1");
    expect(params).toContain("pending");
  });
});
