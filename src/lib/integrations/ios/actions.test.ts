import { describe, expect, it } from "vitest";

import {
  createIosCommandCollector,
  type IosCommandCollector,
} from "@/lib/ios/commands";
import type { StepContext } from "@/lib/workflow/types";

import {
  addCalendarEventAction,
  copyToClipboardAction,
  createReminderAction,
  openUrlAction,
  openUrlInputSchema,
  showNotificationAction,
  speakAction,
} from "./actions";

function contextWith(collector: IosCommandCollector): StepContext {
  return {
    userId: "user-1",
    automationId: "automation-1",
    eventId: "event-1",
    dryRun: false,
    now: () => new Date("2026-06-01T10:00:00.000Z"),
    async getLlm() {
      throw new Error("no LLM in this test");
    },
    async get<T = unknown>(): Promise<T> {
      return collector as T;
    },
  };
}

function contextWithoutIos(): StepContext {
  return {
    ...contextWith(createIosCommandCollector()),
    async get<T = unknown>(): Promise<T> {
      throw new Error(
        'The "ios" connection is not available yet. Connect it in Settings to use this automation.',
      );
    },
  };
}

describe("iPhone actions queue commands", () => {
  it("create_reminder", async () => {
    const collector = createIosCommandCollector();
    const result = await createReminderAction.execute(
      {
        title: "Pay bill",
        notes: "electricity",
        due: "2026-06-10T09:00:00.000Z",
        list: "Bills",
      },
      contextWith(collector),
    );

    expect(collector.list()).toEqual([
      {
        type: "reminder",
        title: "Pay bill",
        notes: "electricity",
        due: "2026-06-10T09:00:00.000Z",
        list: "Bills",
      },
    ]);
    expect(result.output).toEqual({ commandType: "reminder" });
    expect(result.summary).toContain("Pay bill");
  });

  it("add_calendar_event", async () => {
    const collector = createIosCommandCollector();
    await addCalendarEventAction.execute(
      {
        title: "Dentist",
        start: "2026-06-02T15:00:00.000Z",
        end: "2026-06-02T16:00:00.000Z",
        allDay: false,
      },
      contextWith(collector),
    );

    expect(collector.list()).toEqual([
      {
        type: "calendar_event",
        title: "Dentist",
        start: "2026-06-02T15:00:00.000Z",
        end: "2026-06-02T16:00:00.000Z",
        allDay: false,
      },
    ]);
  });

  it("show_notification", async () => {
    const collector = createIosCommandCollector();
    await showNotificationAction.execute(
      { title: "Expense logged", body: "₹349 at Swiggy" },
      contextWith(collector),
    );
    expect(collector.list()).toEqual([
      { type: "notification", title: "Expense logged", body: "₹349 at Swiggy" },
    ]);
  });

  it("open_url", async () => {
    const collector = createIosCommandCollector();
    await openUrlAction.execute(
      { url: "shortcuts://run-shortcut?name=Log%20expense" },
      contextWith(collector),
    );
    expect(collector.list()).toEqual([
      { type: "open_url", url: "shortcuts://run-shortcut?name=Log%20expense" },
    ]);
  });

  it("copy_to_clipboard", async () => {
    const collector = createIosCommandCollector();
    await copyToClipboardAction.execute(
      { text: "123456" },
      contextWith(collector),
    );
    expect(collector.list()).toEqual([{ type: "clipboard", text: "123456" }]);
  });

  it("speak", async () => {
    const collector = createIosCommandCollector();
    await speakAction.execute(
      { text: "You spent 349 rupees" },
      contextWith(collector),
    );
    expect(collector.list()).toEqual([
      { type: "speak", text: "You spent 349 rupees" },
    ]);
  });
});

describe("iPhone actions outside a webhook run", () => {
  it("fails with a clear, actionable message", async () => {
    await expect(
      showNotificationAction.execute(
        { title: "Hi", body: "There" },
        contextWithoutIos(),
      ),
    ).rejects.toThrow(
      /iPhone actions only work in workflows started from an iPhone Shortcut — use push\.notify instead/,
    );
  });
});

describe("open_url validation", () => {
  it("allows https and app schemes, rejects http/javascript", () => {
    expect(openUrlInputSchema.safeParse({ url: "https://example.com/a" }).success).toBe(true);
    expect(openUrlInputSchema.safeParse({ url: "shortcuts://run-shortcut" }).success).toBe(true);
    expect(openUrlInputSchema.safeParse({ url: "x-apple-reminderkit://REMCDReminder" }).success).toBe(true);
    expect(openUrlInputSchema.safeParse({ url: "http://example.com" }).success).toBe(false);
    expect(openUrlInputSchema.safeParse({ url: "javascript:alert(1)" }).success).toBe(false);
    expect(openUrlInputSchema.safeParse({ url: "not a url" }).success).toBe(false);
  });
});
