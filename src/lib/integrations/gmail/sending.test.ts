import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { createRegistry } from "@/lib/workflow/registry";
import { runWorkflow } from "@/lib/workflow/runner";
import {
  createFakeWorkflowStore,
  createTestContext,
} from "@/lib/workflow/test-support";
import type { Integration, TriggerDef, Workflow } from "@/lib/workflow/types";

const storeMocks = vi.hoisted(() => ({
  countSendsInLastDay: vi.fn(),
  getConnectedEmail: vi.fn(),
  readSentMessageId: vi.fn(),
  DAILY_SEND_LIMIT: 20,
  DAILY_SEND_LIMIT_MESSAGE: "Daily sending limit reached (20/day)",
}));

vi.mock("./store", () => storeMocks);

const queueMocks = vi.hoisted(() => ({
  enqueueDelayedSend: vi.fn(),
  cancelDelayedSend: vi.fn(),
}));

vi.mock("./send-queue", () => queueMocks);

import {
  buildForwardBody,
  buildForwardRaw,
  buildForwardSubject,
  buildTextRaw,
} from "./mime";
import { buildDraftReply } from "./reply";
import {
  forwardAction,
  replyAction,
  sendEmailAction,
  sendEmailInputSchema,
} from "./sending";
import { asGmail, contextWithGmail, messageFixture } from "./test-support";

const NOW = new Date("2026-12-15T12:00:00Z");

function decode(raw: string): string {
  return Buffer.from(raw, "base64url").toString("utf8");
}

function callArg(mock: ReturnType<typeof vi.fn>, index = 0): unknown {
  return mock.mock.calls[index][0];
}

beforeEach(() => {
  storeMocks.countSendsInLastDay.mockReset();
  storeMocks.getConnectedEmail.mockReset();
  storeMocks.readSentMessageId.mockReset();
  queueMocks.enqueueDelayedSend.mockReset();
  queueMocks.cancelDelayedSend.mockReset();

  storeMocks.countSendsInLastDay.mockResolvedValue(0);
  storeMocks.getConnectedEmail.mockResolvedValue(null);
  storeMocks.readSentMessageId.mockResolvedValue(null);
  queueMocks.enqueueDelayedSend.mockResolvedValue("job-1");
});

describe("gmail.send_email input validation", () => {
  it("accepts 1–5 literal addresses", () => {
    const parsed = sendEmailInputSchema.safeParse({
      to: ["a@example.com"],
      subject: "Hello",
      body: "Hi",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.sendAfterSeconds).toBe(60);
  });

  it("rejects template recipients and malformed addresses", () => {
    const templated = sendEmailInputSchema.safeParse({
      to: ["{{trigger.fromAddress}}"],
      subject: "Hello",
      body: "Hi",
    });
    expect(templated.success).toBe(false);
    if (!templated.success) {
      expect(JSON.stringify(templated.error.issues)).toMatch(/templates/);
    }

    expect(
      sendEmailInputSchema.safeParse({
        to: ["not-an-address"],
        subject: "Hello",
        body: "Hi",
      }).success,
    ).toBe(false);
  });

  it("rejects more than 5 recipients", () => {
    expect(
      sendEmailInputSchema.safeParse({
        to: Array.from({ length: 6 }, (_, index) => `a${index}@example.com`),
        subject: "Hello",
        body: "Hi",
      }).success,
    ).toBe(false);
  });

  it("marks to/cc literalOnly in the catalog", () => {
    expect(sendEmailAction.inputFields.find((f) => f.name === "to")?.literalOnly).toBe(
      true,
    );
    expect(sendEmailAction.inputFields.find((f) => f.name === "cc")?.literalOnly).toBe(
      true,
    );
  });
});

describe("MIME building", () => {
  it("builds a send with To/Cc, subject and the X-Mailpilot header", () => {
    const raw = buildTextRaw({
      to: ["a@example.com", "b@example.com"],
      cc: ["c@example.com"],
      subject: "Hello",
      body: "Line one\nLine two",
    });
    const text = decode(raw);

    expect(raw).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(text).toContain("To: a@example.com, b@example.com");
    expect(text).toContain("Cc: c@example.com");
    expect(text).toContain("Subject: Hello");
    expect(text).toContain("X-Mailpilot: 1");
    expect(text.endsWith("Line one\r\nLine two")).toBe(true);
  });

  it("builds a reply with Re:, In-Reply-To and References", () => {
    const reply = buildDraftReply(
      {
        threadId: "t1",
        payload: {
          headers: [
            { name: "From", value: "Jane <jane@example.com>" },
            { name: "Subject", value: "Invoice 42" },
            { name: "Message-ID", value: "<abc@mail.example.com>" },
            { name: "References", value: "<root@mail.example.com>" },
          ],
        },
      },
      "Thanks",
    );
    const text = decode(reply.raw);

    expect(reply.subject).toBe("Re: Invoice 42");
    expect(text).toContain("To: Jane <jane@example.com>");
    expect(text).toContain("In-Reply-To: <abc@mail.example.com>");
    expect(text).toContain(
      "References: <root@mail.example.com> <abc@mail.example.com>",
    );
    expect(text).toContain("X-Mailpilot: 1");
  });

  it("reply-all adds thread participants but never the connected account", () => {
    const reply = buildDraftReply(
      {
        payload: {
          headers: [
            { name: "From", value: "Jane <jane@example.com>" },
            { name: "To", value: "me@example.com, Bob <bob@example.com>" },
            { name: "Cc", value: "carol@example.com" },
            { name: "Subject", value: "Hello" },
          ],
        },
      },
      "Hi",
      { replyAll: true, ownAddress: "me@example.com" },
    );

    expect(reply.to).toContain("jane@example.com");
    expect(reply.to).toContain("bob@example.com");
    expect(reply.to).toContain("carol@example.com");
    expect(reply.to).not.toContain("me@example.com");
  });

  it("builds a forward with a Fwd: subject, header block and attachment", () => {
    const subject = buildForwardSubject("Invoice 42");
    expect(subject).toBe("Fwd: Invoice 42");
    expect(buildForwardSubject("fwd: already")).toBe("fwd: already");

    const body = buildForwardBody({
      note: "FYI",
      from: "Jane <jane@example.com>",
      date: "Mon, 14 Dec 2026 10:00:00 +0000",
      subject: "Invoice 42",
      to: "me@example.com",
      body: "Original text",
    });
    expect(body).toContain("FYI");
    expect(body).toContain("---------- Forwarded message ---------");
    expect(body).toContain("From: Jane <jane@example.com>");
    expect(body).toContain("Subject: Invoice 42");
    expect(body).toContain("Original text");

    const raw = buildForwardRaw({
      to: ["accountant@example.com"],
      subject,
      body,
      attachments: [
        {
          filename: "invoice.pdf",
          mimeType: "application/pdf",
          dataBase64Url: Buffer.from("PDFDATA").toString("base64url"),
          size: 7,
        },
      ],
    });
    const text = decode(raw);
    expect(text).toContain("Subject: Fwd: Invoice 42");
    expect(text).toContain("X-Mailpilot: 1");
    expect(text).toContain("multipart/mixed");
    expect(text).toContain('filename="invoice.pdf"');
    expect(text).toContain(Buffer.from("PDFDATA").toString("base64"));
  });
});

describe("gmail.send_email execution", () => {
  it("sends immediately at 0 seconds and cannot be undone", async () => {
    const { gmail, mocks } = asGmail({
      messagesSend: vi.fn(async () => ({ data: { id: "sent-1" } })),
    });
    const ctx = contextWithGmail(gmail, NOW, {
      triggerType: "schedule.cron",
      actionLogId: "log-1",
    });

    const result = await sendEmailAction.execute(
      {
        to: ["a@example.com"],
        subject: "Hi",
        body: "Body text",
        sendAfterSeconds: 0,
      },
      ctx,
    );

    expect(result.output).toMatchObject({ sent: true, messageId: "sent-1", recipientCount: 1 });
    const call = callArg(mocks.messagesSend) as {
      requestBody: { raw: string };
    };
    expect(decode(call.requestBody.raw)).toContain("X-Mailpilot: 1");
    expect(queueMocks.enqueueDelayedSend).not.toHaveBeenCalled();

    await expect(sendEmailAction.undo!(result.undoPayload!, ctx)).rejects.toThrow(
      "Already sent",
    );
  });

  it("creates a draft and schedules gmail-send-draft by default", async () => {
    const { gmail, mocks } = asGmail({
      draftsCreate: vi.fn(async () => ({ data: { id: "draft-1" } })),
    });
    const ctx = contextWithGmail(gmail, NOW, {
      triggerType: "schedule.cron",
      actionLogId: "log-1",
    });

    const result = await sendEmailAction.execute(
      { to: ["a@example.com"], subject: "Hi", body: "Body", sendAfterSeconds: 60 },
      ctx,
    );

    expect(result.output).toMatchObject({ sent: false, draftId: "draft-1" });
    expect(queueMocks.enqueueDelayedSend).toHaveBeenCalledWith(
      { userId: "user-1", actionLogId: "log-1", draftId: "draft-1" },
      60,
    );
    expect(mocks.messagesSend).not.toHaveBeenCalled();
    expect(result.undoPayload).toMatchObject({
      draftId: "draft-1",
      jobId: "job-1",
      actionLogId: "log-1",
      sent: false,
    });
  });

  it("undo cancels the job and deletes the draft inside the window", async () => {
    const { gmail, mocks } = asGmail({
      draftsDelete: vi.fn(async () => ({ data: {} })),
    });
    const ctx = contextWithGmail(gmail, NOW, {
      triggerType: "schedule.cron",
      actionLogId: "log-1",
    });

    await sendEmailAction.undo!(
      { draftId: "draft-1", jobId: "job-1", actionLogId: "log-1", sent: false },
      ctx,
    );

    expect(queueMocks.cancelDelayedSend).toHaveBeenCalledWith("job-1");
    expect(mocks.draftsDelete).toHaveBeenCalledWith({
      userId: "me",
      id: "draft-1",
    });
  });

  it("undo reports Already sent once the job recorded the message id", async () => {
    storeMocks.readSentMessageId.mockResolvedValue("sent-1");
    const { gmail } = asGmail({});

    await expect(
      sendEmailAction.undo!(
        { draftId: "draft-1", jobId: "job-1", actionLogId: "log-1", sent: false },
        contextWithGmail(gmail, NOW),
      ),
    ).rejects.toThrow("Already sent");
    expect(queueMocks.cancelDelayedSend).not.toHaveBeenCalled();
  });

  it("undo tolerates a draft that disappeared", async () => {
    const { gmail } = asGmail({
      draftsDelete: vi.fn(async () => {
        throw Object.assign(new Error("Not Found"), { code: 404 });
      }),
    });

    await expect(
      sendEmailAction.undo!(
        { draftId: "draft-1", jobId: "job-1", actionLogId: "log-1", sent: false },
        contextWithGmail(gmail, NOW),
      ),
    ).resolves.toBeUndefined();
  });
});

describe("sending safeguards", () => {
  it("allows the 20th email but rejects the 21st with the exact message", async () => {
    const { gmail, mocks } = asGmail({
      messagesSend: vi.fn(async () => ({ data: { id: "sent" } })),
    });
    const ctx = contextWithGmail(gmail, NOW, {
      triggerType: "schedule.cron",
      actionLogId: "log-1",
    });

    storeMocks.countSendsInLastDay.mockResolvedValue(19);
    await expect(
      sendEmailAction.execute(
        { to: ["a@example.com"], subject: "S", body: "B", sendAfterSeconds: 0 },
        ctx,
      ),
    ).resolves.toBeDefined();

    storeMocks.countSendsInLastDay.mockResolvedValue(20);
    await expect(
      sendEmailAction.execute(
        { to: ["a@example.com"], subject: "S", body: "B", sendAfterSeconds: 0 },
        ctx,
      ),
    ).rejects.toThrow("Daily sending limit reached (20/day)");
    expect(mocks.messagesSend).toHaveBeenCalledTimes(1);
  });

  it("refuses to send to the connected account from a new-email trigger", async () => {
    storeMocks.getConnectedEmail.mockResolvedValue("me@example.com");
    const { gmail, mocks } = asGmail({
      messagesSend: vi.fn(async () => ({ data: { id: "sent" } })),
    });

    await expect(
      sendEmailAction.execute(
        { to: ["me@example.com"], subject: "S", body: "B", sendAfterSeconds: 0 },
        contextWithGmail(gmail, NOW, {
          triggerType: "gmail.new_email",
          actionLogId: "log-1",
        }),
      ),
    ).rejects.toThrow(/own address/);
    expect(mocks.messagesSend).not.toHaveBeenCalled();
  });

  it("allows the same address from a non-email trigger", async () => {
    storeMocks.getConnectedEmail.mockResolvedValue("me@example.com");
    const { gmail, mocks } = asGmail({
      messagesSend: vi.fn(async () => ({ data: { id: "sent" } })),
    });

    await expect(
      sendEmailAction.execute(
        { to: ["me@example.com"], subject: "S", body: "B", sendAfterSeconds: 0 },
        contextWithGmail(gmail, NOW, {
          triggerType: "schedule.cron",
          actionLogId: "log-1",
        }),
      ),
    ).resolves.toBeDefined();
    expect(mocks.messagesSend).toHaveBeenCalled();
  });
});

describe("gmail.reply", () => {
  it("sends an in-thread reply with the original recipients and headers", async () => {
    const { gmail, mocks } = asGmail({
      messagesGet: vi.fn(async () => ({
        data: messageFixture({
          headers: {
            From: "Jane <jane@example.com>",
            To: "me@example.com",
            Subject: "Invoice",
            "Message-ID": "<m1@example.com>",
          },
        }),
      })),
      messagesSend: vi.fn(async () => ({ data: { id: "sent-reply" } })),
    });

    const result = await replyAction.execute(
      { gmailId: "m1", body: "Thanks", replyAll: false, sendAfterSeconds: 0 },
      contextWithGmail(gmail, NOW, {
        triggerType: "schedule.cron",
        actionLogId: "log-1",
      }),
    );

    const call = callArg(mocks.messagesSend) as {
      requestBody: { raw: string; threadId?: string };
    };
    expect(call.requestBody.threadId).toBe("thread-1");
    const text = decode(call.requestBody.raw);
    expect(text).toContain("To: Jane <jane@example.com>");
    expect(text).toContain("Subject: Re: Invoice");
    expect(text).toContain("In-Reply-To: <m1@example.com>");
    expect(result.output).toMatchObject({ sent: true, recipientCount: 1 });
  });
});

describe("gmail.forward", () => {
  it("forwards the original text and re-attaches small files when asked", async () => {
    const { gmail, mocks } = asGmail({
      messagesGet: vi.fn(async () => ({
        data: messageFixture({
          headers: {
            From: "Jane <jane@example.com>",
            To: "me@example.com",
            Subject: "Invoice",
            Date: "Mon, 14 Dec 2026 10:00:00 +0000",
          },
          body: "Original text",
          parts: [
            {
              filename: "invoice.pdf",
              mimeType: "application/pdf",
              body: { size: 7, attachmentId: "att-1" },
            },
          ],
        }),
      })),
      attachmentsGet: vi.fn(async () => ({
        data: { data: Buffer.from("PDFDATA").toString("base64url") },
      })),
      draftsCreate: vi.fn(async () => ({ data: { id: "draft-1" } })),
    });

    const result = await forwardAction.execute(
      {
        gmailId: "m1",
        to: ["accountant@example.com"],
        includeAttachments: true,
        sendAfterSeconds: 60,
      },
      contextWithGmail(gmail, NOW, {
        triggerType: "schedule.cron",
        actionLogId: "log-1",
      }),
    );

    expect(mocks.attachmentsGet).toHaveBeenCalledWith({
      userId: "me",
      messageId: "m1",
      id: "att-1",
    });
    const draft = callArg(mocks.draftsCreate) as {
      requestBody: { message: { raw: string } };
    };
    const text = decode(draft.requestBody.message.raw);
    expect(text).toContain("Subject: Fwd: Invoice");
    expect(text).toContain("---------- Forwarded message ---------");
    expect(text).toContain("Original text");
    expect(text).toContain('filename="invoice.pdf"');
    expect(result.output).toMatchObject({ sent: false, draftId: "draft-1" });
  });

  it("does not download attachments unless includeAttachments is true", async () => {
    const { gmail, mocks } = asGmail({
      messagesGet: vi.fn(async () => ({
        data: messageFixture({
          headers: { Subject: "Note" },
          body: "Body",
          parts: [
            {
              filename: "big.zip",
              mimeType: "application/zip",
              body: { size: 25 * 1024 * 1024, attachmentId: "att-1" },
            },
          ],
        }),
      })),
      draftsCreate: vi.fn(async () => ({ data: { id: "draft-1" } })),
    });

    await forwardAction.execute(
      {
        gmailId: "m1",
        to: ["a@example.com"],
        includeAttachments: false,
        sendAfterSeconds: 60,
      },
      contextWithGmail(gmail, NOW, {
        triggerType: "schedule.cron",
        actionLogId: "log-1",
      }),
    );

    expect(mocks.attachmentsGet).not.toHaveBeenCalled();
  });

  it("rejects attachments over 20 MB", async () => {
    const { gmail, mocks } = asGmail({
      messagesGet: vi.fn(async () => ({
        data: messageFixture({
          headers: { Subject: "Huge" },
          body: "Body",
          parts: [
            {
              filename: "huge.bin",
              mimeType: "application/octet-stream",
              body: { size: 21 * 1024 * 1024, attachmentId: "att-1" },
            },
          ],
        }),
      })),
    });

    await expect(
      forwardAction.execute(
        {
          gmailId: "m1",
          to: ["a@example.com"],
          includeAttachments: true,
          sendAfterSeconds: 60,
        },
        contextWithGmail(gmail, NOW, {
          triggerType: "schedule.cron",
          actionLogId: "log-1",
        }),
      ),
    ).rejects.toThrow(/over 20 MB/);
    expect(mocks.attachmentsGet).not.toHaveBeenCalled();
  });
});

describe("action_log params never contain the body or subject text", () => {
  it("stores only counts via logParams", () => {
    const body = "TOP SECRET BODY";
    const subject = "TOP SECRET SUBJECT";
    const params = sendEmailAction.logParams!({
      to: ["a@example.com", "b@example.com"],
      cc: ["c@example.com"],
      subject,
      body,
      sendAfterSeconds: 60,
    });

    expect(params).toEqual({
      recipientCount: 2,
      ccCount: 1,
      subjectLength: subject.length,
      sendAfterSeconds: 60,
    });
    expect(JSON.stringify(params)).not.toContain("TOP SECRET");
  });

  it("the runner persists the sanitised params", async () => {
    const body = "TOP SECRET BODY";
    const subject = "TOP SECRET SUBJECT";
    const { gmail, mocks } = asGmail({
      messagesSend: vi.fn(async () => ({ data: { id: "sent" } })),
    });

    const trigger: TriggerDef = {
      type: "gmail.new_email",
      title: "t",
      description: "t",
      configSchema: z.object({}),
      configFields: [],
      outputFields: [],
      hydrate: async () => ({}),
    };
    const integration: Integration = {
      id: "gmail",
      title: "Gmail",
      description: "t",
      connection: "google",
      triggers: [trigger],
      actions: [sendEmailAction],
    };
    const workflow: Workflow = {
      version: 2,
      trigger: { type: "gmail.new_email", config: {} },
      steps: [
        {
          id: "s1",
          type: "gmail.send_email",
          input: {
            to: ["a@example.com"],
            subject,
            body,
            sendAfterSeconds: 0,
          },
        },
      ],
    };
    const store = createFakeWorkflowStore();

    const result = await runWorkflow(
      {
        workflow,
        event: {
          userId: "user-1",
          triggerType: "gmail.new_email",
          eventId: "e1",
          ref: {},
          occurredAt: NOW.toISOString(),
        },
        automation: { id: "automation-1", version: 1, mode: "auto" },
      },
      {
        registry: createRegistry([integration]),
        store,
        createContext: (params) =>
          createTestContext({
            ...params,
            get: (async () => ({ gmail })) as never,
          }),
      },
    );

    expect(result.status).toBe("completed");
    expect(mocks.messagesSend).toHaveBeenCalledTimes(1);
    expect(store.logs[0].params).toEqual({
      recipientCount: 1,
      ccCount: 0,
      subjectLength: subject.length,
      sendAfterSeconds: 0,
    });
    expect(JSON.stringify(store.logs[0].params)).not.toContain("TOP SECRET");
  });
});
