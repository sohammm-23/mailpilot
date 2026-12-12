import { beforeEach, describe, expect, it, vi } from "vitest";

const sendMocks = vi.hoisted(() => ({
  enforceSendSafeguards: vi.fn(),
  deliverEmail: vi.fn(),
  gmailSendingActions: [],
}));

vi.mock("./sending", () => sendMocks);

const oneClickMocks = vi.hoisted(() => ({
  postOneClickUnsubscribe: vi.fn(),
}));

vi.mock("./one-click", () => oneClickMocks);

import {
  markSpamAction,
  trashAction,
  unsubscribeAction,
} from "./actions";
import { asGmail, contextWithGmail, messageFixture } from "./test-support";
import {
  isOneClickPost,
  parseMailtoUnsubscribe,
  parseUnsubscribeLinks,
} from "./unsubscribe";

const NOW = new Date("2026-12-15T12:00:00Z");

function ctx(gmail: Parameters<typeof contextWithGmail>[0]) {
  return contextWithGmail(gmail, NOW, {
    triggerType: "schedule.cron",
    actionLogId: "log-1",
  });
}

beforeEach(() => {
  sendMocks.enforceSendSafeguards.mockReset();
  sendMocks.deliverEmail.mockReset();
  oneClickMocks.postOneClickUnsubscribe.mockReset();
  sendMocks.enforceSendSafeguards.mockResolvedValue(undefined);
  sendMocks.deliverEmail.mockResolvedValue({
    output: { sent: true, messageId: "sent-1", recipientCount: 1 },
    summary: "sent the unsubscribe email",
  });
});

describe("gmail.trash", () => {
  it("trashes the message and untrashes it on undo", async () => {
    const { gmail, mocks } = asGmail({
      messagesTrash: vi.fn(async () => ({ data: {} })),
      messagesUntrash: vi.fn(async () => ({ data: {} })),
    });
    const context = ctx(gmail);

    const result = await trashAction.execute({ gmailId: "m1" }, context);
    expect(mocks.messagesTrash).toHaveBeenCalledWith({
      userId: "me",
      id: "m1",
    });
    expect(result.undoPayload).toEqual({ gmailId: "m1" });

    await trashAction.undo!(result.undoPayload!, context);
    expect(mocks.messagesUntrash).toHaveBeenCalledWith({
      userId: "me",
      id: "m1",
    });
  });
});

describe("gmail.mark_spam", () => {
  it("adds SPAM and removes INBOX, then restores the previous labels", async () => {
    const messagesGet = vi
      .fn()
      .mockResolvedValueOnce({
        data: { id: "m1", labelIds: ["INBOX", "UNREAD", "Label_1"] },
      })
      .mockResolvedValueOnce({
        data: { id: "m1", labelIds: ["SPAM", "UNREAD", "Label_1"] },
      });
    const { gmail, mocks } = asGmail({
      messagesGet,
      messagesModify: vi.fn(async () => ({ data: {} })),
    });
    const context = ctx(gmail);

    const result = await markSpamAction.execute({ gmailId: "m1" }, context);
    expect(mocks.messagesModify).toHaveBeenCalledWith({
      userId: "me",
      id: "m1",
      requestBody: { addLabelIds: ["SPAM"], removeLabelIds: ["INBOX"] },
    });
    expect(result.undoPayload).toEqual({
      gmailId: "m1",
      previousLabelIds: ["INBOX", "UNREAD", "Label_1"],
    });

    await markSpamAction.undo!(result.undoPayload!, context);
    expect(mocks.messagesModify).toHaveBeenLastCalledWith({
      userId: "me",
      id: "m1",
      requestBody: { addLabelIds: ["INBOX"], removeLabelIds: ["SPAM"] },
    });
  });
});

describe("unsubscribe header parsing", () => {
  it("parses https, http and mailto entries", () => {
    const links = parseUnsubscribeLinks(
      "<https://lists.example.com/u>, <http://old.example.com/u>, <mailto:unsub@example.com?subject=Unsubscribe>",
    );
    expect(links.https).toEqual(["https://lists.example.com/u"]);
    expect(links.http).toEqual(["http://old.example.com/u"]);
    expect(links.mailto).toEqual([
      "mailto:unsub@example.com?subject=Unsubscribe",
    ]);
  });

  it("detects the RFC 8058 post header", () => {
    expect(isOneClickPost("List-Unsubscribe=One-Click")).toBe(true);
    expect(isOneClickPost("List-Unsubscribe=One-Click; foo")).toBe(true);
    expect(isOneClickPost("")).toBe(false);
  });

  it("parses a mailto target's address, subject and body", () => {
    expect(
      parseMailtoUnsubscribe(
        "mailto:unsub@example.com?subject=Bye&body=Please%20remove%20me",
      ),
    ).toEqual({
      address: "unsub@example.com",
      subject: "Bye",
      body: "Please remove me",
    });
  });
});

describe("gmail.unsubscribe", () => {
  it("POSTs the RFC 8058 one-click body to an https endpoint", async () => {
    const { gmail } = asGmail({
      messagesGet: vi.fn(async () => ({
        data: messageFixture({
          headers: {
            "List-Unsubscribe": "<https://lists.example.com/u/reset>",
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          },
        }),
      })),
    });

    const result = await unsubscribeAction.execute({ gmailId: "m1" }, ctx(gmail));

    expect(oneClickMocks.postOneClickUnsubscribe).toHaveBeenCalledWith(
      "https://lists.example.com/u/reset",
    );
    expect(result.output).toEqual({ gmailId: "m1", method: "one-click" });
    expect(sendMocks.deliverEmail).not.toHaveBeenCalled();
  });

  it("sends an unsubscribe email when the header has a mailto target", async () => {
    const { gmail, mocks } = asGmail({
      messagesGet: vi.fn(async () => ({
        data: messageFixture({
          headers: {
            "List-Unsubscribe":
              "<mailto:unsub@lists.example.com?subject=Unsubscribe>",
          },
        }),
      })),
    });

    const result = await unsubscribeAction.execute({ gmailId: "m1" }, ctx(gmail));

    expect(sendMocks.enforceSendSafeguards).toHaveBeenCalledWith(expect.anything(), [
      "unsub@lists.example.com",
    ]);
    expect(sendMocks.deliverEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: ["unsub@lists.example.com"],
        recipientCount: 1,
        sendAfterSeconds: 0,
      }),
    );
    const deliverArg = sendMocks.deliverEmail.mock.calls[0][0] as {
      raw: string;
    };
    const text = Buffer.from(deliverArg.raw, "base64url").toString("utf8");
    expect(text).toContain("To: unsub@lists.example.com");
    expect(text).toContain("Subject: Unsubscribe");
    expect(text).toContain("X-Mailpilot: 1");
    // The one-click POST path is not used for mailto.
    expect(oneClickMocks.postOneClickUnsubscribe).not.toHaveBeenCalled();
    expect(result.output).toEqual({ gmailId: "m1", method: "email" });
    expect(mocks.messagesSend).not.toHaveBeenCalled();
  });

  it("fails clearly when the email has no unsubscribe link", async () => {
    const { gmail } = asGmail({
      messagesGet: vi.fn(async () => ({
        data: messageFixture({ headers: { Subject: "No list headers" } }),
      })),
    });

    await expect(
      unsubscribeAction.execute({ gmailId: "m1" }, ctx(gmail)),
    ).rejects.toThrow("This email has no unsubscribe link");
  });

  it("never follows a plain-http unsubscribe link", async () => {
    const { gmail } = asGmail({
      messagesGet: vi.fn(async () => ({
        data: messageFixture({
          headers: {
            "List-Unsubscribe": "<http://lists.example.com/u>",
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          },
        }),
      })),
    });

    await expect(
      unsubscribeAction.execute({ gmailId: "m1" }, ctx(gmail)),
    ).rejects.toThrow(/not HTTPS/);
    expect(oneClickMocks.postOneClickUnsubscribe).not.toHaveBeenCalled();
  });
});
