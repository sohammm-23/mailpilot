import { beforeEach, describe, expect, it, vi } from "vitest";

import { hashQuestion, withCache } from "@/lib/llm/cache";

const dbMock = vi.hoisted(() => {
  const onConflictDoNothing = vi.fn(async () => undefined);
  const values = vi.fn(() => ({ onConflictDoNothing }));
  const insert = vi.fn(() => ({ values }));
  const limit = vi.fn();
  const where = vi.fn(() => ({ limit }));
  const from = vi.fn(() => ({ where }));
  const select = vi.fn(() => ({ from }));

  return {
    select,
    from,
    where,
    limit,
    insert,
    values,
    onConflictDoNothing,
  };
});

vi.mock("@/lib/db", () => ({
  db: { select: dbMock.select, insert: dbMock.insert },
}));

beforeEach(() => {
  dbMock.onConflictDoNothing.mockReset().mockResolvedValue(undefined);
  dbMock.values.mockReset().mockReturnValue({
    onConflictDoNothing: dbMock.onConflictDoNothing,
  });
  dbMock.insert.mockReset().mockReturnValue({ values: dbMock.values });
  dbMock.limit.mockReset();
  dbMock.where.mockReset().mockReturnValue({ limit: dbMock.limit });
  dbMock.from.mockReset().mockReturnValue({ where: dbMock.where });
  dbMock.select.mockReset().mockReturnValue({ from: dbMock.from });
});

describe("hashQuestion", () => {
  it("returns a stable sha256 hex digest", () => {
    const hash = hashQuestion("Is this an interview invitation?");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(hashQuestion("Is this an interview invitation?"));
    expect(hash).not.toBe(hashQuestion("Is this a receipt?"));
  });
});

describe("withCache", () => {
  it("returns a cached answer without calling the model", async () => {
    dbMock.limit.mockResolvedValue([{ answer: { answer: false } }]);
    const fn = vi.fn(async () => ({ answer: true }));

    const result = await withCache("user_1", "gmail_1", "Is this spam?", fn);

    expect(result).toEqual({ answer: false });
    expect(fn).not.toHaveBeenCalled();
    expect(dbMock.insert).not.toHaveBeenCalled();
  });

  it("computes and stores a missing answer with the question hash", async () => {
    dbMock.limit.mockResolvedValue([]);
    const fn = vi.fn(async () => ({ answer: true, confidence: 0.9 }));

    const result = await withCache("user_1", "gmail_1", "Is this spam?", fn);

    expect(result).toEqual({ answer: true, confidence: 0.9 });
    expect(fn).toHaveBeenCalledTimes(1);
    expect(dbMock.values).toHaveBeenCalledWith({
      user_id: "user_1",
      gmail_id: "gmail_1",
      question_hash: hashQuestion("Is this spam?"),
      answer: { answer: true, confidence: 0.9 },
    });
    expect(dbMock.onConflictDoNothing).toHaveBeenCalledTimes(1);
  });

  it("scopes cache entries by user, message and question", async () => {
    dbMock.limit.mockResolvedValue([]);
    await withCache("user_1", "gmail_1", "First question?", async () => 1);
    await withCache("user_1", "gmail_1", "Second question?", async () => 2);
    await withCache("user_2", "gmail_1", "First question?", async () => 3);

    const stored = dbMock.values.mock.calls.map(
      (call) =>
        (call as unknown as [Record<string, unknown>])[0],
    );
    expect(stored).toHaveLength(3);
    expect(stored[0].question_hash).not.toBe(stored[1].question_hash);
    expect(stored[0].user_id).toBe("user_1");
    expect(stored[2].user_id).toBe("user_2");
  });

  it("propagates errors from the model function without storing", async () => {
    dbMock.limit.mockResolvedValue([]);
    const fn = vi.fn(async () => {
      throw new Error("model failed");
    });

    await expect(
      withCache("user_1", "gmail_1", "Is this spam?", fn),
    ).rejects.toThrow("model failed");
    expect(dbMock.insert).not.toHaveBeenCalled();
  });
});
