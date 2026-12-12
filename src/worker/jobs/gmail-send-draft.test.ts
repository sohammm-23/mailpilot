import type { Job } from "pg-boss";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { asGmail } from "../../lib/integrations/gmail/test-support";

import { runGmailSendDraftJob, type GmailSendDraftDeps } from "./gmail-send-draft";

function job(data: unknown): Job<unknown> {
  return { data } as Job<unknown>;
}

function deps(overrides: Partial<GmailSendDraftDeps> = {}) {
  const logger = { warn: vi.fn() };
  const value = {
    loadActionLog: vi.fn(async () => ({
      userId: "user-1",
      action: "gmail.send_email",
      status: "done" as const,
    })),
    getGmail: vi.fn(),
    markSent: vi.fn(async () => undefined),
    logger,
    ...overrides,
  } as GmailSendDraftDeps & { logger: typeof logger };
  return value;
}

const DATA = {
  userId: "user-1",
  actionLogId: "log-1",
  draftId: "draft-1",
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("gmail-send-draft job", () => {
  it("sends the draft when the action is still done and the draft exists", async () => {
    const { gmail, mocks } = asGmail({
      draftsGet: vi.fn(async () => ({ data: { id: "draft-1" } })),
      draftsSend: vi.fn(async () => ({ data: { id: "sent-1" } })),
    });
    const d = deps({ getGmail: vi.fn(async () => gmail) });

    await runGmailSendDraftJob(job(DATA), d);

    expect(mocks.draftsGet).toHaveBeenCalledWith({
      userId: "me",
      id: "draft-1",
      format: "metadata",
    });
    expect(mocks.draftsSend).toHaveBeenCalledWith({
      userId: "me",
      requestBody: { id: "draft-1" },
    });
    expect(d.markSent).toHaveBeenCalledWith("user-1", "log-1", "sent-1");
  });

  it("does nothing when the action was undone before the window elapsed", async () => {
    const { gmail, mocks } = asGmail();
    const d = deps({
      loadActionLog: vi.fn(async () => ({
        userId: "user-1",
        action: "gmail.send_email",
        status: "undone" as const,
      })),
      getGmail: vi.fn(async () => gmail),
    });

    await runGmailSendDraftJob(job(DATA), d);

    expect(mocks.draftsSend).not.toHaveBeenCalled();
    expect(d.markSent).not.toHaveBeenCalled();
  });

  it("does not send when the draft no longer exists", async () => {
    const { gmail, mocks } = asGmail({
      draftsGet: vi.fn(async () => {
        throw Object.assign(new Error("Not Found"), { code: 404 });
      }),
    });
    const d = deps({ getGmail: vi.fn(async () => gmail) });

    await runGmailSendDraftJob(job(DATA), d);

    expect(mocks.draftsSend).not.toHaveBeenCalled();
    expect(d.markSent).not.toHaveBeenCalled();
  });

  it("skips a log owned by another user or a non-sending action", async () => {
    const { gmail, mocks } = asGmail();

    const otherUser = deps({
      loadActionLog: vi.fn(async () => ({
        userId: "user-2",
        action: "gmail.send_email",
        status: "done" as const,
      })),
      getGmail: vi.fn(async () => gmail),
    });
    await runGmailSendDraftJob(job(DATA), otherUser);
    expect(otherUser.getGmail).not.toHaveBeenCalled();

    const notSending = deps({
      loadActionLog: vi.fn(async () => ({
        userId: "user-1",
        action: "gmail.star",
        status: "done" as const,
      })),
      getGmail: vi.fn(async () => gmail),
    });
    await runGmailSendDraftJob(job(DATA), notSending);
    expect(mocks.draftsSend).not.toHaveBeenCalled();
  });

  it("ignores invalid job data", async () => {
    const d = deps();

    await runGmailSendDraftJob(job({ userId: "user-1" }), d);

    expect(d.loadActionLog).not.toHaveBeenCalled();
    expect(d.logger.warn).toHaveBeenCalledWith(
      "ignoring invalid job data",
      expect.any(Object),
    );
  });

  it("does not throw when Gmail returns no message id", async () => {
    const { gmail } = asGmail({
      draftsGet: vi.fn(async () => ({ data: {} })),
      draftsSend: vi.fn(async () => ({ data: {} })),
    });
    const d = deps({ getGmail: vi.fn(async () => gmail) });

    await expect(runGmailSendDraftJob(job(DATA), d)).resolves.toBeUndefined();
    expect(d.markSent).not.toHaveBeenCalled();
  });
});
