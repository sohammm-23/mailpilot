import { describe, expect, it } from "vitest";

import { parseActivityFilters, parseActivityTab, undoActionInputSchema } from "./schema";

const uuid = "11111111-1111-4111-8111-111111111111";

describe("parseActivityFilters", () => {
  it("defaults to all statuses on the first page", () => {
    expect(parseActivityFilters({})).toEqual({ status: undefined, page: 0 });
  });

  it("accepts a known status", () => {
    expect(parseActivityFilters({ status: "failed" })).toEqual({
      status: "failed",
      page: 0,
    });
  });

  it("ignores an unknown status instead of throwing", () => {
    expect(parseActivityFilters({ status: "nope" })).toEqual({
      status: undefined,
      page: 0,
    });
  });

  it("coerces the page number", () => {
    expect(parseActivityFilters({ page: "3" })).toEqual({
      status: undefined,
      page: 3,
    });
  });

  it("falls back to page 0 for invalid or negative pages", () => {
    expect(parseActivityFilters({ page: "abc" }).page).toBe(0);
    expect(parseActivityFilters({ page: "-1" }).page).toBe(0);
    expect(parseActivityFilters({ page: "1.5" }).page).toBe(0);
  });
});

describe("parseActivityTab", () => {
  it("defaults to the action log", () => {
    expect(parseActivityTab(undefined)).toBe("actions");
    expect(parseActivityTab("nope")).toBe("actions");
  });

  it("accepts the runs tab", () => {
    expect(parseActivityTab("runs")).toBe("runs");
    expect(parseActivityTab(["runs", "actions"])).toBe("runs");
  });
});

describe("undoActionInputSchema", () => {
  it("requires a UUID action log id", () => {
    expect(undoActionInputSchema.safeParse({ actionLogId: uuid }).success).toBe(
      true,
    );
    expect(
      undoActionInputSchema.safeParse({ actionLogId: "../../etc/passwd" })
        .success,
    ).toBe(false);
    expect(undoActionInputSchema.safeParse({}).success).toBe(false);
  });
});
