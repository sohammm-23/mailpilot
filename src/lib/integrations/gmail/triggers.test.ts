import { describe, expect, it, vi } from "vitest";

import {
  asGmail,
  b64,
  contextWithGmail,
  messageFixture,
} from "./test-support";
import {
  attachmentMatches,
  attachmentTrigger,
  configToFilterConditions,
  findThreadsAwaitingReply,
  isMailpilotMessageEvent,
  matchesSearchQuery,
  newEmailTrigger,
  noReplyTrigger,
  searchTrigger,
} from "./triggers";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-12-15T12:00:00Z");

function eventRef(gmailId: string) {
  return {
    userId: "user-1",
    triggerType: "gmail.new_email",
    eventId: gmailId,
    ref: { gmailId },
    occurredAt: NOW.toISOString(),
  };
}

describe("gmail.new_email hydrate", () => {
  it("fetches the message fresh and resolves label ids to names", async () => {
    const body = "x".repeat(5000);
    const messagesGet = vi.fn(async () => ({
      data: messageFixture({
        id: "m1",
        threadId: "t1",
        headers: {
          From: '"Acme Billing" <billing@acme.com>',
          To: "me@example.com",
          Subject: "Your invoice",
        },
        body,
        labelIds: ["INBOX", "Label_2", "UNKNOWN_ID"],
      }),
    }));
    const labelsList = vi.fn(async () => ({
      data: {
        labels: [
          { id: "INBOX", name: "Inbox", type: "system" },
          { id: "Label_2", name: "Finance", type: "user" },
        ],
      },
    }));
    const { gmail } = asGmail({ messagesGet, labelsList });

    const output = await newEmailTrigger.hydrate(
      eventRef("m1"),
      contextWithGmail(gmail, NOW),
    );

    expect(messagesGet).toHaveBeenCalledWith({
      userId: "me",
      id: "m1",
      format: "full",
      metadataHeaders: undefined,
    });
    expect(output).toMatchObject({
      gmailId: "m1",
      threadId: "t1",
      from: '"Acme Billing" <billing@acme.com>',
      fromAddress: "billing@acme.com",
      fromName: "Acme Billing",
      to: "me@example.com",
      subject: "Your invoice",
      labels: ["Inbox", "Finance"],
      hasAttachment: false,
      attachmentNames: [],
    });
    expect(output.body).toHaveLength(4000);
    expect(output.receivedAt).toBe("2026-12-15T10:00:00.000Z");
  });

  it("reports attachment filenames", async () => {
    const { gmail } = asGmail({
      messagesGet: vi.fn(async () => ({
        data: messageFixture({
          parts: [
            {
              filename: "invoice.pdf",
              mimeType: "application/pdf",
              body: { size: 10, attachmentId: "a1" },
            },
            {
              filename: "notes.txt",
              mimeType: "text/plain",
              body: { size: 5, attachmentId: "a2" },
            },
          ],
        }),
      })),
      labelsList: vi.fn(async () => ({ data: { labels: [] } })),
    });

    const output = await attachmentTrigger.hydrate(
      eventRef("m1"),
      contextWithGmail(gmail, NOW),
    );

    expect(output.hasAttachment).toBe(true);
    expect(output.attachmentNames).toEqual(["invoice.pdf", "notes.txt"]);
    expect(output.labels).toEqual([]);
  });

  it("throws when the event ref has no gmailId", async () => {
    const { gmail } = asGmail({});
    await expect(
      newEmailTrigger.hydrate(
        {
          userId: "user-1",
          triggerType: "gmail.new_email",
          eventId: "e",
          ref: {},
          occurredAt: NOW.toISOString(),
        },
        contextWithGmail(gmail, NOW),
      ),
    ).rejects.toThrow(/gmailId/);
  });

  it("flags mailpilot's own sent mail via X-Mailpilot", async () => {
    const messagesGet = vi.fn(async () => ({
      data: messageFixture({
        id: "m1",
        headers: { From: "me@example.com", Subject: "Automated", "X-Mailpilot": "1" },
      }),
    }));
    const { gmail } = asGmail({
      messagesGet,
      labelsList: vi.fn(async () => ({ data: { labels: [] } })),
    });

    const output = await newEmailTrigger.hydrate(
      eventRef("m1"),
      contextWithGmail(gmail, NOW),
    );
    expect(output.sentByMailpilot).toBe(true);
    await expect(isMailpilotMessageEvent(gmail, eventRef("m1"))).resolves.toBe(
      true,
    );
  });

  it("does not flag ordinary inbound mail", async () => {
    const messagesGet = vi.fn(async () => ({
      data: messageFixture({ id: "m1", headers: { From: "jane@example.com" } }),
    }));
    const { gmail } = asGmail({
      messagesGet,
      labelsList: vi.fn(async () => ({ data: { labels: [] } })),
    });

    const output = await newEmailTrigger.hydrate(
      eventRef("m1"),
      contextWithGmail(gmail, NOW),
    );
    expect(output.sentByMailpilot).toBe(false);
    await expect(isMailpilotMessageEvent(gmail, eventRef("m1"))).resolves.toBe(
      false,
    );
  });

  it("exposes hasUnsubscribe from the List-Unsubscribe header", async () => {
    const headerMessage = messageFixture({
      id: "m1",
      headers: {
        "List-Unsubscribe": "<https://lists.example.com/u>",
      },
    });
    const plainMessage = messageFixture({ id: "m2", headers: {} });

    const { gmail } = asGmail({
      messagesGet: vi.fn(async ({ id }: { id: string }) => ({
        data: id === "m1" ? headerMessage : plainMessage,
      })),
      labelsList: vi.fn(async () => ({ data: { labels: [] } })),
    });

    await expect(
      newEmailTrigger.hydrate(eventRef("m1"), contextWithGmail(gmail, NOW)),
    ).resolves.toMatchObject({ hasUnsubscribe: true });
    await expect(
      newEmailTrigger.hydrate(eventRef("m2"), contextWithGmail(gmail, NOW)),
    ).resolves.toMatchObject({ hasUnsubscribe: false });
  });
});

describe("gmail.new_email_matching_search matching", () => {
  it("checks whether the message id is among the newest search hits", async () => {
    const messagesList = vi.fn(async () => ({
      data: { messages: [{ id: "m1" }, { id: "m2" }] },
    }));
    const { gmail } = asGmail({ messagesList });

    await expect(
      matchesSearchQuery(gmail, "from:amazon.in subject:delivered", "m2"),
    ).resolves.toBe(true);
    expect(messagesList).toHaveBeenCalledWith({
      userId: "me",
      q: "from:amazon.in subject:delivered",
      maxResults: 100,
      includeSpamTrash: false,
    });

    await expect(
      matchesSearchQuery(gmail, "from:amazon.in", "m9"),
    ).resolves.toBe(false);
  });

  it("returns false for an empty query without calling Gmail", async () => {
    const { gmail, mocks } = asGmail({});
    await expect(matchesSearchQuery(gmail, "  ", "m1")).resolves.toBe(false);
    expect(mocks.messagesList).not.toHaveBeenCalled();
  });
});

describe("gmail.new_attachment matching", () => {
  it("checks filename and MIME type fragments", async () => {
    const messagesGet = vi.fn(async () => ({
      data: messageFixture({
        parts: [
          {
            filename: "Invoice July.pdf",
            mimeType: "application/pdf",
            body: { size: 10, attachmentId: "a1" },
          },
        ],
      }),
    }));
    const { gmail } = asGmail({ messagesGet });

    await expect(
      attachmentMatches(gmail, "m1", { filenameContains: ".pdf" }),
    ).resolves.toBe(true);
    await expect(
      attachmentMatches(gmail, "m1", { mimeType: "PDF" }),
    ).resolves.toBe(true);
    await expect(
      attachmentMatches(gmail, "m1", { filenameContains: "csv" }),
    ).resolves.toBe(false);
  });

  it("returns false when the message has no attachment", async () => {
    const { gmail } = asGmail({
      messagesGet: vi.fn(async () => ({
        data: messageFixture({ body: "no attachments" }),
      })),
    });

    await expect(attachmentMatches(gmail, "m1", {})).resolves.toBe(false);
  });
});

describe("configToFilterConditions", () => {
  it("maps every config key to a condition on the hydrated output", () => {
    expect(
      configToFilterConditions({
        from: "Amazon.IN",
        subjectContains: "delivered",
        label: "Orders",
        hasAttachment: true,
      }),
    ).toEqual([
      { left: "{{trigger.fromAddress}}", op: "contains", right: "amazon.in" },
      { left: "{{trigger.subject}}", op: "contains", right: "delivered" },
      { left: "{{trigger.labels}}", op: "contains", right: "Orders" },
      { left: "{{trigger.hasAttachment}}", op: "is_true" },
    ]);
  });

  it("returns no conditions for an empty config", () => {
    expect(configToFilterConditions({})).toEqual([]);
  });
});

describe("sample()", () => {
  it("returns recent inbox messages as trigger events, newest first", async () => {
    const { gmail, mocks } = asGmail({
      messagesList: vi.fn(async () => ({
        data: { messages: [{ id: "a" }, { id: "b" }] },
      })),
      messagesGet: vi.fn(async ({ id }: { id: string }) => ({
        data: { id, internalDate: String(Date.UTC(2026, 11, 15, 9, 0, 0)) },
      })),
    });

    const events = await newEmailTrigger.sample!(
      contextWithGmail(gmail, NOW),
      2,
    );

    expect(mocks.messagesList).toHaveBeenCalledWith({
      userId: "me",
      maxResults: 2,
      pageToken: undefined,
      includeSpamTrash: false,
      labelIds: ["INBOX"],
    });
    expect(events).toEqual([
      {
        userId: "user-1",
        triggerType: "gmail.new_email",
        eventId: "a",
        ref: { gmailId: "a" },
        occurredAt: "2026-12-15T09:00:00.000Z",
      },
      {
        userId: "user-1",
        triggerType: "gmail.new_email",
        eventId: "b",
        ref: { gmailId: "b" },
        occurredAt: "2026-12-15T09:00:00.000Z",
      },
    ]);
  });

  it("scans recent messages and keeps only those with attachments", async () => {
    const { gmail } = asGmail({
      messagesList: vi.fn(async () => ({
        data: { messages: [{ id: "plain" }, { id: "with-file" }] },
      })),
      messagesGet: vi.fn(async ({ id }: { id: string }) => ({
        data:
          id === "with-file"
            ? messageFixture({
                id,
                parts: [
                  {
                    filename: "a.pdf",
                    mimeType: "application/pdf",
                    body: { size: 1, attachmentId: "x" },
                  },
                ],
              })
            : messageFixture({ id, body: "hello" }),
      })),
    });

    const events = await attachmentTrigger.sample!(
      contextWithGmail(gmail, NOW),
      1,
    );

    expect(events).toHaveLength(1);
    expect(events[0].eventId).toBe("with-file");
  });

  it("tags search samples with the search trigger type", async () => {
    const { gmail } = asGmail({
      messagesList: vi.fn(async () => ({
        data: { messages: [{ id: "a" }] },
      })),
      messagesGet: vi.fn(async ({ id }: { id: string }) => ({
        data: { id, internalDate: String(NOW.getTime()) },
      })),
    });

    const events = await searchTrigger.sample!(
      contextWithGmail(gmail, NOW),
      1,
    );

    expect(events[0].triggerType).toBe("gmail.new_email_matching_search");
  });
});

describe("findThreadsAwaitingReply", () => {
  function thread(
    id: string,
    messages: {
      id: string;
      ageDays: number;
      sent: boolean;
    }[],
  ) {
    return {
      data: {
        id,
        messages: messages.map((message) => ({
          id: message.id,
          internalDate: String(NOW.getTime() - message.ageDays * DAY_MS),
          labelIds: message.sent ? ["SENT"] : ["INBOX"],
          payload: {
            headers: [{ name: "Subject", value: `Subject ${message.id}` }],
          },
        })),
      },
    };
  }

  it("returns sent threads whose last message is older than N days", async () => {
    const messagesList = vi.fn(async () => ({
      data: {
        messages: [
          { id: "s1", threadId: "t1" },
          { id: "s2", threadId: "t2" },
          { id: "s3", threadId: "t3" },
          { id: "s1b", threadId: "t1" },
        ],
      },
    }));
    const threadsGet = vi.fn(async ({ id }: { id: string }) => {
      if (id === "t1") {
        return thread("t1", [{ id: "s1", ageDays: 5, sent: true }]);
      }
      if (id === "t2") {
        return thread("t2", [{ id: "s2", ageDays: 1, sent: true }]);
      }
      return thread("t3", [
        { id: "s3", ageDays: 6, sent: true },
        { id: "r3", ageDays: 2, sent: false },
      ]);
    });
    const { gmail } = asGmail({ messagesList, threadsGet });

    const awaiting = await findThreadsAwaitingReply(gmail, 3, NOW);

    expect(messagesList).toHaveBeenCalledWith({
      userId: "me",
      q: "in:sent older_than:3d newer_than:63d",
      maxResults: 100,
      includeSpamTrash: false,
    });
    expect(awaiting).toEqual([
      {
        threadId: "t1",
        gmailId: "s1",
        subject: "Subject s1",
        sentAt: "2026-12-10T12:00:00.000Z",
        waitingDays: 5,
      },
    ]);
    // t1 is inspected once even though it appeared twice in the list.
    expect(threadsGet).toHaveBeenCalledTimes(3);
  });

  it("hydrates a no-reply trigger event from the last sent message", async () => {
    const { gmail } = asGmail({
      messagesGet: vi.fn(async () => ({
        data: messageFixture({
          headers: {
            From: "me@example.com",
            To: "jane@example.com",
            Subject: "Following up",
          },
          labelIds: ["SENT"],
        }),
      })),
      labelsList: vi.fn(async () => ({
        data: { labels: [{ id: "SENT", name: "Sent", type: "system" }] },
      })),
    });

    const output = await noReplyTrigger.hydrate(
      {
        userId: "user-1",
        triggerType: "gmail.no_reply_after",
        eventId: "m1",
        ref: { gmailId: "m1" },
        occurredAt: NOW.toISOString(),
      },
      contextWithGmail(gmail, NOW),
    );

    expect(output.labels).toEqual(["Sent"]);
    expect(output.subject).toBe("Following up");
  });

  it("decodes base64url fixtures (sanity check)", () => {
    expect(Buffer.from(b64("ok"), "base64url").toString("utf8")).toBe("ok");
  });
});
