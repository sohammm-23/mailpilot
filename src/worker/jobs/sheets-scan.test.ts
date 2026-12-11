import type { GoogleServices } from "@/lib/integrations/google-services";
import type { SheetLink } from "@/lib/integrations/sheets/store";
import type { TriggerEvent } from "@/lib/workflow/types";
import { describe, expect, it, vi } from "vitest";

import {
  SHEETS_SCAN_CRON,
  SHEETS_SCAN_JOB,
  newRowEventId,
  scanNewRows,
  type ScanNewRowsDeps,
} from "./sheets-scan";

const LINK: SheetLink = {
  spreadsheetId: "ss-1",
  url: "https://docs.google.com/spreadsheets/d/ss-1/edit",
  sheetTitle: "Sheet1",
};

type Harness = {
  deps: ScanNewRowsDeps;
  enqueue: ReturnType<typeof vi.fn>;
  setCount: ReturnType<typeof vi.fn>;
  setRows: (rows: string[][]) => void;
  counts: Map<string, number | null>;
};

function harness(
  options: {
    rows?: string[][];
    baseline?: number | null;
    sheets?: string[];
  } = {},
): Harness {
  let rows = options.rows ?? [
    ["Date", "Merchant", "Amount"],
    ["2026-12-01", "Swiggy", "349"],
  ];
  const counts = new Map<string, number | null>();
  for (const sheet of options.sheets ?? ["Expenses"]) {
    counts.set(sheet, options.baseline ?? null);
  }
  const enqueue = vi.fn<(event: TriggerEvent) => Promise<void>>(async () => {});
  const setCount = vi.fn(async (userId: string, sheet: string, count: number) => {
    void userId;
    counts.set(sheet, count);
  });

  return {
    enqueue,
    setCount,
    counts,
    setRows: (next) => {
      rows = next;
    },
    deps: {
      loadWatches: async () =>
        (options.sheets ?? ["Expenses"]).map((sheet) => ({
          automationId: `auto-${sheet}`,
          sheet,
        })),
      getServices: async () => ({}) as GoogleServices,
      getLink: async () => LINK,
      getLastRowCount: async (_userId, sheet) => counts.get(sheet) ?? null,
      setLastRowCount: setCount,
      enqueueEvent: enqueue,
      readRows: async () => rows,
      now: () => new Date("2026-12-15T12:00:00Z"),
    },
  };
}

describe("sheets scan", () => {
  it("records a baseline on the first scan without replaying existing rows", async () => {
    const h = harness({ baseline: null });

    const result = await scanNewRows("user-1", h.deps);

    expect(result).toEqual({ sheets: 0, newRows: 0 });
    expect(h.enqueue).not.toHaveBeenCalled();
    expect(h.setCount).toHaveBeenCalledWith("user-1", "Expenses", 1);
  });

  it("emits one event per newly appended row with rowNumber", async () => {
    const h = harness({
      baseline: 1,
      rows: [
        ["Date", "Merchant", "Amount"],
        ["2026-12-01", "Swiggy", "349"],
        ["2026-12-02", "Uber", "220"],
        ["2026-12-03", "BigBasket", "900"],
      ],
    });

    const result = await scanNewRows("user-1", h.deps);

    expect(result).toEqual({ sheets: 1, newRows: 2 });
    expect(h.enqueue).toHaveBeenCalledTimes(2);
    const first = h.enqueue.mock.calls[0]![0] as TriggerEvent;
    expect(first).toMatchObject({
      userId: "user-1",
      triggerType: "sheets.new_row",
      ref: { sheet: "Expenses", rowNumber: 3 },
      occurredAt: "2026-12-15T12:00:00.000Z",
    });
    expect(first.eventId).toBe(
      newRowEventId("ss-1", 3, ["2026-12-02", "Uber", "220"]),
    );
    expect(h.setCount).toHaveBeenCalledWith("user-1", "Expenses", 3);
  });

  it("resets the watermark when rows are removed", async () => {
    const h = harness({
      baseline: 5,
      rows: [["Date", "Merchant", "Amount"]],
    });

    const result = await scanNewRows("user-1", h.deps);

    expect(result).toEqual({ sheets: 0, newRows: 0 });
    expect(h.enqueue).not.toHaveBeenCalled();
    expect(h.setCount).toHaveBeenCalledWith("user-1", "Expenses", 0);
  });

  it("emits one event per sheet even when several automations watch it", async () => {
    const h = harness({
      baseline: 0,
      rows: [["Date"], ["2026-12-01"]],
    });
    h.deps.loadWatches = async () => [
      { automationId: "auto-1", sheet: "Expenses" },
      { automationId: "auto-2", sheet: "expenses" },
    ];

    const result = await scanNewRows("user-1", h.deps);

    expect(result.newRows).toBe(1);
    expect(h.enqueue).toHaveBeenCalledTimes(1);
  });

  it("exposes its pg-boss name and 15-minute cron", () => {
    expect(SHEETS_SCAN_JOB).toBe("sheets-scan");
    expect(SHEETS_SCAN_CRON).toBe("*/15 * * * *");
  });
});
