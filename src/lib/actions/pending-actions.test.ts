import { describe, expect, it } from "vitest";

import {
  createCalendarEventExecutor,
  followupReminderExecutor,
  telegramNotifyExecutor,
} from "./pending-actions";
import { createMockGmail, makeEmail } from "./test-support";
import { ActionNotAvailableError } from "./types";

describe("pending action executors", () => {
  const { gmail } = createMockGmail();
  const ctx = {
    userId: "user-1",
    email: makeEmail(),
    gmail,
    automationId: null,
  };

  it("create_calendar_event reports that it is coming soon", () => {
    expect(() =>
      createCalendarEventExecutor.execute({ type: "create_calendar_event" }, ctx),
    ).toThrow(ActionNotAvailableError);
    expect(() =>
      createCalendarEventExecutor.execute({ type: "create_calendar_event" }, ctx),
    ).toThrow(/coming soon/);
  });

  it("telegram_notify reports that it is coming soon", () => {
    expect(() =>
      telegramNotifyExecutor.execute(
        { type: "telegram_notify", template: "summary" },
        ctx,
      ),
    ).toThrow(/coming soon/);
  });

  it("followup_reminder reports that it is coming soon", () => {
    expect(() =>
      followupReminderExecutor.execute(
        { type: "followup_reminder", days: 3 },
        ctx,
      ),
    ).toThrow(/coming soon/);
  });

  it("has no undo implementation yet", () => {
    expect(createCalendarEventExecutor.undo).toBeUndefined();
    expect(telegramNotifyExecutor.undo).toBeUndefined();
    expect(followupReminderExecutor.undo).toBeUndefined();
  });
});
