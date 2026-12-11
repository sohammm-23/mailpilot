import { describe, expect, it } from "vitest";

import { approvalActionInputSchema } from "./schema";

const uuid = "11111111-1111-4111-8111-111111111111";

describe("approvalActionInputSchema", () => {
  it("accepts a UUID action log id", () => {
    expect(
      approvalActionInputSchema.safeParse({ actionLogId: uuid }).success,
    ).toBe(true);
  });

  it("rejects arbitrary client-supplied ids", () => {
    expect(
      approvalActionInputSchema.safeParse({ actionLogId: "1 OR 1=1" }).success,
    ).toBe(false);
    expect(approvalActionInputSchema.safeParse({}).success).toBe(false);
  });
});
