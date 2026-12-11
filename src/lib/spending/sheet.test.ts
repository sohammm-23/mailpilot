import type { sheets_v4 } from "googleapis";
import { describe, expect, it, vi } from "vitest";

import { expenseRowsFromValues, readExpenseRows } from "./sheet";

describe("expenseRowsFromValues", () => {
  it("maps canonical headers to expense records", () => {
    const rows = expenseRowsFromValues([
      ["Date", "Merchant", "Category", "Amount", "Currency", "Source", "Note"],
      ["2026-12-01", "Swiggy", "Food", "349", "INR", "SMS", "lunch"],
    ]);

    expect(rows).toEqual([
      {
        date: "2026-12-01",
        merchant: "Swiggy",
        category: "Food",
        amount: "349",
        currency: "INR",
        source: "SMS",
        note: "lunch",
      },
    ]);
  });

  it("tolerates reordered headers and skips blank rows", () => {
    const rows = expenseRowsFromValues([
      ["Amount", "Date", "Merchant"],
      ["₹1,299.50", "2026-12-02", "BigBasket"],
      ["", "", ""],
    ]);

    expect(rows).toEqual([
      {
        date: "2026-12-02",
        merchant: "BigBasket",
        category: "",
        amount: "₹1,299.50",
        currency: "",
        source: "",
        note: "",
      },
    ]);
  });

  it("returns no rows when only the header exists", () => {
    expect(expenseRowsFromValues([["Date", "Amount"]])).toEqual([]);
  });
});

describe("readExpenseRows", () => {
  it("reads the sheet with unformatted values", async () => {
    const get = vi.fn().mockResolvedValue({
      data: {
        values: [
          ["Date", "Merchant", "Category", "Amount", "Currency"],
          ["2026-12-01", "Swiggy", "Food", 349, "INR"],
        ],
      },
    });
    const sheets = {
      spreadsheets: { values: { get } },
    } as unknown as sheets_v4.Sheets;

    const rows = await readExpenseRows(sheets, {
      spreadsheetId: "ss-1",
      url: "https://docs.google.com/spreadsheets/d/ss-1/edit",
      sheetTitle: "Sheet1",
    });

    expect(get).toHaveBeenCalledWith(
      expect.objectContaining({
        spreadsheetId: "ss-1",
        range: "'Sheet1'!A1:Z5001",
        valueRenderOption: "UNFORMATTED_VALUE",
      }),
    );
    expect(rows[0]?.amount).toBe("349");
  });
});
