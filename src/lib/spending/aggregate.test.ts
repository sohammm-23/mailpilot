import { describe, expect, it } from "vitest";

import {
  aggregateMonth,
  compareMonthTotals,
  currentMonthKey,
  daysInMonth,
  formatMoney,
  isMonthKey,
  monthKeyInTimeZone,
  monthKeyOf,
  monthLabel,
  parseAmount,
  parseSheetDate,
  shiftMonth,
  type ExpenseRecord,
} from "./aggregate";

const DAY_MS = 24 * 60 * 60 * 1000;

function record(
  overrides: Partial<ExpenseRecord> = {},
): ExpenseRecord {
  return {
    date: "2026-12-01",
    merchant: "Swiggy",
    category: "Food",
    amount: "349",
    currency: "INR",
    ...overrides,
  };
}

describe("parseAmount", () => {
  it("parses Indian currency formatting and plain numbers", () => {
    expect(parseAmount("₹1,299.50")).toBe(1299.5);
    expect(parseAmount("1299.5")).toBe(1299.5);
    expect(parseAmount("INR 499")).toBe(499);
    expect(parseAmount("  ₹ 1,299 ")).toBe(1299);
    expect(parseAmount(42.25)).toBe(42.25);
  });

  it("handles European separators and negatives", () => {
    expect(parseAmount("1.299,50")).toBe(1299.5);
    expect(parseAmount("1299,50")).toBe(1299.5);
    expect(parseAmount("(500)")).toBe(-500);
    expect(parseAmount("-₹499")).toBe(-499);
  });

  it("returns null when there is no finite amount", () => {
    expect(parseAmount("")).toBeNull();
    expect(parseAmount("   ")).toBeNull();
    expect(parseAmount("abc")).toBeNull();
    expect(parseAmount(Number.NaN)).toBeNull();
    expect(parseAmount(true)).toBeNull();
  });
});

describe("parseSheetDate", () => {
  it("parses ISO, slash dates and Sheets serials", () => {
    expect(parseSheetDate("2026-12-01T10:30:00.000Z")).toEqual({
      year: 2026,
      month: 12,
      day: 1,
    });
    expect(parseSheetDate("2026/12/15")).toEqual({
      year: 2026,
      month: 12,
      day: 15,
    });
    expect(parseSheetDate("15/12/2026")).toEqual({
      year: 2026,
      month: 12,
      day: 15,
    });
    // Ambiguous d/m vs m/d: day-first (India) wins.
    expect(parseSheetDate("01/12/2026")).toEqual({
      year: 2026,
      month: 12,
      day: 1,
    });

    const serial = (Date.UTC(2026, 11, 15) - Date.UTC(1899, 11, 30)) / DAY_MS;
    expect(parseSheetDate(serial)).toEqual({ year: 2026, month: 12, day: 15 });
  });

  it("rejects impossible dates", () => {
    expect(parseSheetDate("2026-02-30")).toBeNull();
    expect(parseSheetDate("not a date")).toBeNull();
    expect(parseSheetDate(10)).toBeNull();
  });
});

describe("month helpers", () => {
  it("derives month keys from date cells", () => {
    expect(monthKeyOf("2026-12-01")).toBe("2026-12");
    expect(monthKeyOf("15/12/2026")).toBe("2026-12");
    expect(monthKeyOf("nonsense")).toBeNull();
  });

  it("uses the user's time zone for the current month", () => {
    const instant = new Date("2026-11-30T20:00:00.000Z");
    expect(monthKeyInTimeZone(instant, "Asia/Kolkata")).toBe("2026-12");
    expect(monthKeyInTimeZone(instant, "UTC")).toBe("2026-11");
    expect(currentMonthKey(new Date("2026-12-11T00:00:00.000Z"), "Asia/Kolkata")).toBe(
      "2026-12",
    );
  });

  it("shifts months across year boundaries", () => {
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-06", 12)).toBe("2027-06");
  });

  it("validates and labels month keys", () => {
    expect(isMonthKey("2026-12")).toBe(true);
    expect(isMonthKey("2026-13")).toBe(false);
    expect(isMonthKey("2026-1")).toBe(false);
    expect(monthLabel("2026-12")).toBe("December 2026");
    expect(daysInMonth("2026-02")).toBe(28);
    expect(daysInMonth("2028-02")).toBe(29);
  });
});

describe("aggregateMonth", () => {
  const rows: ExpenseRecord[] = [
    record({ amount: "₹1,299.50" }),
    record({ date: "2026-12-02", merchant: "BigBasket", category: "Groceries", amount: "INR 499" }),
    record({ date: "2026-12-02", merchant: "Zomato", amount: "300" }),
    record({ date: "2026-12-15", merchant: "Uber", category: "Transport", amount: "220" }),
    record({ date: "2026-12-03", merchant: "Mystery", category: "Food", amount: "abc" }),
    record({ date: "2026-12-04", merchant: "Misc", category: "", amount: "100" }),
    record({ date: "2026-11-30", merchant: "Old", amount: "999" }),
  ];

  it("filters by month and sums amounts by category", () => {
    const summary = aggregateMonth(rows, "2026-12");

    expect(summary.month).toBe("2026-12");
    expect(summary.label).toBe("December 2026");
    expect(summary.count).toBe(6);
    expect(summary.total).toBeCloseTo(2418.5);
    expect(summary.currency).toBe("INR");
    expect(summary.byCategory).toEqual([
      { key: "Food", total: 1599.5 },
      { key: "Groceries", total: 499 },
      { key: "Transport", total: 220 },
      { key: "Other", total: 100 },
    ]);
  });

  it("returns top merchants and a daily trend", () => {
    const summary = aggregateMonth(rows, "2026-12");

    expect(summary.topMerchants).toEqual([
      { name: "Swiggy", total: 1299.5, count: 1 },
      { name: "BigBasket", total: 499, count: 1 },
      { name: "Zomato", total: 300, count: 1 },
      { name: "Uber", total: 220, count: 1 },
      { name: "Misc", total: 100, count: 1 },
    ]);
    expect(summary.daily).toHaveLength(31);
    expect(summary.daily[0]).toEqual({ day: 1, total: 1299.5 });
    expect(summary.daily[1]).toEqual({ day: 2, total: 799 });
    expect(summary.daily[14]).toEqual({ day: 15, total: 220 });
    expect(summary.maxDaily).toBe(1299.5);
  });

  it("returns an empty summary for a month with no expenses", () => {
    const summary = aggregateMonth(rows, "2025-01");
    expect(summary.total).toBe(0);
    expect(summary.count).toBe(0);
    expect(summary.byCategory).toEqual([]);
    expect(summary.topMerchants).toEqual([]);
    expect(summary.maxDaily).toBe(0);
  });
});

describe("compareMonthTotals", () => {
  it("computes direction and percentage change", () => {
    expect(compareMonthTotals(1200, 1000)).toEqual({
      previousTotal: 1000,
      absolute: 200,
      percent: 20,
      direction: "up",
    });
    expect(compareMonthTotals(800, 1000)).toMatchObject({
      absolute: -200,
      percent: -20,
      direction: "down",
    });
    expect(compareMonthTotals(1000, 1000)).toMatchObject({
      absolute: 0,
      percent: 0,
      direction: "flat",
    });
  });

  it("has no percentage when the previous month was zero", () => {
    expect(compareMonthTotals(500, 0)).toEqual({
      previousTotal: 0,
      absolute: 500,
      percent: null,
      direction: "up",
    });
  });
});

describe("formatMoney", () => {
  it("formats Indian rupees and falls back for unknown currencies", () => {
    expect(formatMoney(1299.5, "INR")).toMatch(/₹\s?1,299\.5/);
    expect(formatMoney(10, "NOT_A_CURRENCY")).toContain("10.00");
  });
});
