import { describe, expect, it } from "vitest";

import { listWorkflowRuns, parseStepRecords, RUNS_PAGE_SIZE } from "./runs";
import {
  collectSqlParams,
  createQueryDbMock,
  whereArgument,
} from "./test-support";

function makeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    automationName: "Expense logger",
    triggerType: "gmail.new_email",
    status: "completed" as const,
    mode: "suggest" as const,
    error: null,
    createdAt: new Date("2026-01-01T10:00:00Z"),
    steps: [
      {
        stepId: "s1",
        type: "gmail.star",
        status: "done",
        summary: "starred the email",
        output: { body: "secret email body" },
        actionLogId: "log-1",
      },
    ],
    ...overrides,
  };
}

describe("parseStepRecords", () => {
  it("keeps summaries and drops raw outputs", () => {
    const steps = parseStepRecords(makeRow().steps);

    expect(steps).toEqual([
      {
        stepId: "s1",
        type: "gmail.star",
        status: "done",
        summary: "starred the email",
        output: null,
        actionLogId: "log-1",
      },
    ]);
  });

  it("ignores malformed entries", () => {
    expect(
      parseStepRecords([
        null,
        "nope",
        { stepId: "s1", status: "done" },
        { stepId: "s2", type: "gmail.star", status: "exploded" },
      ]),
    ).toEqual([]);
  });

  it("returns an empty list for a non-array value", () => {
    expect(parseStepRecords({})).toEqual([]);
    expect(parseStepRecords(undefined)).toEqual([]);
  });
});

describe("listWorkflowRuns", () => {
  it("maps rows and parses the step records", async () => {
    const mock = createQueryDbMock([makeRow()]);

    const page = await listWorkflowRuns(mock.db, "user-1");

    expect(page.runs[0]).toMatchObject({
      id: "11111111-1111-4111-8111-111111111111",
      automationName: "Expense logger",
      triggerType: "gmail.new_email",
      status: "completed",
      mode: "suggest",
    });
    expect(page.runs[0].steps[0].output).toBeNull();
    expect(page.runs[0].steps[0].summary).toBe("starred the email");
  });

  it("scopes the query to the signed-in user", async () => {
    const mock = createQueryDbMock([]);

    await listWorkflowRuns(mock.db, "user-1");

    expect(collectSqlParams(whereArgument(mock))).toContain("user-1");
  });

  it("fetches one extra row and reports hasMore", async () => {
    const mock = createQueryDbMock([
      makeRow(),
      makeRow({ id: "22222222-2222-4222-8222-222222222222" }),
      makeRow({ id: "33333333-3333-4333-8333-333333333333" }),
    ]);

    const page = await listWorkflowRuns(mock.db, "user-1", { pageSize: 2 });

    expect(page.runs).toHaveLength(2);
    expect(page.hasMore).toBe(true);
    const limitCall = mock.calls.find((call) => call.method === "limit");
    expect(limitCall?.args[0]).toBe(3);
  });

  it("uses the default page size", async () => {
    const mock = createQueryDbMock([]);

    const page = await listWorkflowRuns(mock.db, "user-1");

    expect(page.pageSize).toBe(RUNS_PAGE_SIZE);
  });
});
