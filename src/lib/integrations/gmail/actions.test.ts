import type { gmail_v1 } from "googleapis";
import { describe, expect, it, vi } from "vitest";

import {
  addLabelAction,
  archiveAction,
  buildDraftReply,
  createDraftReplyAction,
  getAttachmentsAction,
  markImportantAction,
  markReadAction,
  markUnreadAction,
  moveToInboxAction,
  removeLabelAction,
  searchAction,
  starAction,
  unstarAction,
  type GmailIdInput,
} from "./actions";
import {
  asGmail,
  contextWithGmail,
  messageFixture,
} from "./test-support";

function modifyCall(add: string[], remove: string[]) {
  return {
    userId: "me",
    id: "m1",
    requestBody: { addLabelIds: add, removeLabelIds: remove },
  };
}

type ToggleAction = typeof starAction;

type ToggleCase = {
  name: string;
  action: ToggleAction;
  /** Label ids currently on the message. */
  labelIds: string[];
  /** Expected modify request, or null when the action is a no-op. */
  modify: { add: string[]; remove: string[] } | null;
  /** Undo should invert `modify`. */
  undo?: { add: string[]; remove: string[] };
};

const toggleCases: ToggleCase[] = [
  {
    name: "star adds STARRED and undo removes it",
    action: starAction,
    labelIds: ["INBOX"],
    modify: { add: ["STARRED"], remove: [] },
    undo: { add: [], remove: ["STARRED"] },
  },
  {
    name: "unstar removes STARRED and undo adds it",
    action: unstarAction,
    labelIds: ["STARRED"],
    modify: { add: [], remove: ["STARRED"] },
    undo: { add: ["STARRED"], remove: [] },
  },
  {
    name: "mark_read removes UNREAD and undo adds it",
    action: markReadAction,
    labelIds: ["UNREAD"],
    modify: { add: [], remove: ["UNREAD"] },
    undo: { add: ["UNREAD"], remove: [] },
  },
  {
    name: "mark_unread adds UNREAD and undo removes it",
    action: markUnreadAction,
    labelIds: ["INBOX"],
    modify: { add: ["UNREAD"], remove: [] },
    undo: { add: [], remove: ["UNREAD"] },
  },
  {
    name: "archive removes INBOX and undo restores it",
    action: archiveAction,
    labelIds: ["INBOX"],
    modify: { add: [], remove: ["INBOX"] },
    undo: { add: ["INBOX"], remove: [] },
  },
  {
    name: "move_to_inbox adds INBOX and undo archives",
    action: moveToInboxAction,
    labelIds: ["Label_9"],
    modify: { add: ["INBOX"], remove: [] },
    undo: { add: [], remove: ["INBOX"] },
  },
  {
    name: "mark_important adds IMPORTANT and undo removes it",
    action: markImportantAction,
    labelIds: ["INBOX"],
    modify: { add: ["IMPORTANT"], remove: [] },
    undo: { add: [], remove: ["IMPORTANT"] },
  },
];

describe("label toggle actions", () => {
  for (const testCase of toggleCases) {
    it(testCase.name, async () => {
      const { gmail, mocks } = asGmail({
        messagesGet: vi.fn(async () => ({
          data: { id: "m1", labelIds: testCase.labelIds },
        })),
        messagesModify: vi.fn(async () => ({ data: {} })),
      });
      const ctx = contextWithGmail(gmail);

      const result = await testCase.action.execute(
        { gmailId: "m1" } satisfies GmailIdInput,
        ctx,
      );

      expect(mocks.messagesModify).toHaveBeenCalledTimes(1);
      expect(mocks.messagesModify).toHaveBeenCalledWith(
        modifyCall(testCase.modify!.add, testCase.modify!.remove),
      );
      expect(result.undoPayload).toEqual({
        gmailId: "m1",
        addLabelIds: testCase.undo!.add,
        removeLabelIds: testCase.undo!.remove,
      });

      await testCase.action.undo!(result.undoPayload!, ctx);
      expect(mocks.messagesModify).toHaveBeenCalledTimes(2);
      expect(mocks.messagesModify).toHaveBeenLastCalledWith(
        modifyCall(testCase.undo!.add, testCase.undo!.remove),
      );
    });
  }

  it("is a no-op when the label state already matches", async () => {
    const { gmail, mocks } = asGmail({
      messagesGet: vi.fn(async () => ({
        data: { id: "m1", labelIds: ["STARRED"] },
      })),
      messagesModify: vi.fn(async () => ({ data: {} })),
    });
    const ctx = contextWithGmail(gmail);

    const result = await starAction.execute({ gmailId: "m1" }, ctx);

    expect(result.summary).toBe("email was already starred");
    expect(result.undoPayload).toEqual({ noop: true });
    expect(mocks.messagesModify).not.toHaveBeenCalled();

    await starAction.undo!(result.undoPayload!, ctx);
    expect(mocks.messagesModify).not.toHaveBeenCalled();
  });

  it("unstar is a no-op when the email is not starred", async () => {
    const { gmail, mocks } = asGmail({
      messagesGet: vi.fn(async () => ({ data: { id: "m1", labelIds: [] } })),
      messagesModify: vi.fn(async () => ({ data: {} })),
    });

    const result = await unstarAction.execute(
      { gmailId: "m1" },
      contextWithGmail(gmail),
    );

    expect(result.undoPayload).toEqual({ noop: true });
    expect(mocks.messagesModify).not.toHaveBeenCalled();
  });

  it("archive is a no-op when the email is already archived", async () => {
    const { gmail, mocks } = asGmail({
      messagesGet: vi.fn(async () => ({
        data: { id: "m1", labelIds: ["Label_1"] },
      })),
      messagesModify: vi.fn(async () => ({ data: {} })),
    });

    const result = await archiveAction.execute(
      { gmailId: "m1" },
      contextWithGmail(gmail),
    );

    expect(result.undoPayload).toEqual({ noop: true });
    expect(mocks.messagesModify).not.toHaveBeenCalled();
  });
});

describe("gmail.add_label", () => {
  it("resolves an existing label (case-insensitive) and detaches it on undo", async () => {
    const { gmail, mocks } = asGmail({
      messagesGet: vi.fn(async () => ({ data: { id: "m1", labelIds: [] } })),
      messagesModify: vi.fn(async () => ({ data: {} })),
      labelsList: vi.fn(async () => ({
        data: { labels: [{ id: "Label_7", name: "Expenses", type: "user" }] },
      })),
      labelsCreate: vi.fn(),
    });
    const ctx = contextWithGmail(gmail);

    const result = await addLabelAction.execute(
      { gmailId: "m1", label: "expenses" },
      ctx,
    );

    expect(mocks.labelsCreate).not.toHaveBeenCalled();
    expect(mocks.messagesModify).toHaveBeenCalledWith(
      modifyCall(["Label_7"], []),
    );
    expect(result.undoPayload).toMatchObject({
      gmailId: "m1",
      removeLabelIds: ["Label_7"],
      labelId: "Label_7",
      labelWasCreated: false,
    });

    await addLabelAction.undo!(result.undoPayload!, ctx);
    expect(mocks.messagesModify).toHaveBeenLastCalledWith(
      modifyCall([], ["Label_7"]),
    );
  });

  it("creates the label when it does not exist", async () => {
    const { gmail, mocks } = asGmail({
      messagesGet: vi.fn(async () => ({ data: { id: "m1", labelIds: [] } })),
      messagesModify: vi.fn(async () => ({ data: {} })),
      labelsList: vi.fn(async () => ({ data: { labels: [] } })),
      labelsCreate: vi.fn(async () => ({ data: { id: "Label_8" } })),
    });
    const ctx = contextWithGmail(gmail);

    const result = await addLabelAction.execute(
      { gmailId: "m1", label: "Clients" },
      ctx,
    );

    expect(mocks.labelsCreate).toHaveBeenCalledWith({
      userId: "me",
      requestBody: {
        name: "Clients",
        labelListVisibility: "labelShow",
        messageListVisibility: "show",
      },
    });
    expect(result.undoPayload).toMatchObject({
      labelWasCreated: true,
      removeLabelIds: ["Label_8"],
    });
  });

  it("is a no-op when the message already has the label", async () => {
    const { gmail, mocks } = asGmail({
      messagesGet: vi.fn(async () => ({
        data: { id: "m1", labelIds: ["Label_7"] },
      })),
      messagesModify: vi.fn(async () => ({ data: {} })),
      labelsList: vi.fn(async () => ({
        data: { labels: [{ id: "Label_7", name: "Expenses", type: "user" }] },
      })),
    });

    const result = await addLabelAction.execute(
      { gmailId: "m1", label: "Expenses" },
      contextWithGmail(gmail),
    );

    expect(result.undoPayload).toEqual({ noop: true });
    expect(mocks.messagesModify).not.toHaveBeenCalled();
  });
});

describe("gmail.remove_label", () => {
  it("detaches a user label and re-attaches it on undo", async () => {
    const { gmail, mocks } = asGmail({
      messagesGet: vi.fn(async () => ({
        data: { id: "m1", labelIds: ["INBOX", "Label_7"] },
      })),
      messagesModify: vi.fn(async () => ({ data: {} })),
      labelsList: vi.fn(async () => ({
        data: { labels: [{ id: "Label_7", name: "Clients", type: "user" }] },
      })),
      labelsCreate: vi.fn(),
    });
    const ctx = contextWithGmail(gmail);

    const result = await removeLabelAction.execute(
      { gmailId: "m1", label: "Clients" },
      ctx,
    );

    expect(mocks.messagesModify).toHaveBeenCalledWith(
      modifyCall([], ["Label_7"]),
    );
    expect(result.undoPayload).toMatchObject({
      addLabelIds: ["Label_7"],
    });

    await removeLabelAction.undo!(result.undoPayload!, ctx);
    expect(mocks.messagesModify).toHaveBeenLastCalledWith(
      modifyCall(["Label_7"], []),
    );
  });

  it("is a no-op when the label does not exist", async () => {
    const { gmail, mocks } = asGmail({
      messagesGet: vi.fn(async () => ({ data: { id: "m1", labelIds: [] } })),
      messagesModify: vi.fn(async () => ({ data: {} })),
      labelsList: vi.fn(async () => ({ data: { labels: [] } })),
    });

    const result = await removeLabelAction.execute(
      { gmailId: "m1", label: "Missing" },
      contextWithGmail(gmail),
    );

    expect(result.summary).toMatch(/does not exist/);
    expect(result.undoPayload).toEqual({ noop: true });
    expect(mocks.messagesModify).not.toHaveBeenCalled();
  });
});

function draftMessageFixture(): gmail_v1.Schema$Message {
  return {
    id: "m1",
    threadId: "t1",
    payload: {
      headers: [
        { name: "From", value: "Jane Doe <jane@example.com>" },
        { name: "Reply-To", value: "replies@example.com" },
        { name: "Subject", value: "Invoice 42" },
        { name: "Message-ID", value: "<abc@mail.example.com>" },
        { name: "References", value: "<root@mail.example.com>" },
      ],
    },
  };
}

describe("gmail.create_draft_reply", () => {
  it("creates an in-thread reply draft with correct headers and deletes it on undo", async () => {
    const { gmail, mocks } = asGmail({
      messagesGet: vi.fn(async () => ({ data: draftMessageFixture() })),
      draftsCreate: vi.fn(async () => ({ data: { id: "draft_1" } })),
      draftsDelete: vi.fn(async () => ({ data: {} })),
    });
    const ctx = contextWithGmail(gmail);

    const result = await createDraftReplyAction.execute(
      { gmailId: "m1", body: "Thanks, I will pay today." },
      ctx,
    );

    expect(result.output).toEqual({
      draftId: "draft_1",
      gmailId: "m1",
      to: "replies@example.com",
      subject: "Re: Invoice 42",
    });

    const createCall = mocks.draftsCreate.mock.calls[0][0] as {
      userId: string;
      requestBody: { message: { raw: string; threadId?: string } };
    };
    expect(createCall.userId).toBe("me");
    expect(createCall.requestBody.message.threadId).toBe("t1");

    const raw = Buffer.from(
      createCall.requestBody.message.raw,
      "base64url",
    ).toString("utf8");
    expect(raw).toContain("To: replies@example.com");
    expect(raw).toContain("Subject: Re: Invoice 42");
    expect(raw).toContain("In-Reply-To: <abc@mail.example.com>");
    expect(raw).toContain(
      "References: <root@mail.example.com> <abc@mail.example.com>",
    );
    expect(raw.endsWith("Thanks, I will pay today.")).toBe(true);

    await createDraftReplyAction.undo!(result.undoPayload!, ctx);
    expect(mocks.draftsDelete).toHaveBeenCalledWith({
      userId: "me",
      id: "draft_1",
    });
  });

  it("keeps an existing Re: subject and sanitises header newlines", () => {
    const reply = buildDraftReply(
      {
        threadId: "t1",
        payload: {
          headers: [
            { name: "From", value: "a@example.com\r\nBcc: evil@example.com" },
            { name: "Subject", value: "re: Hello" },
          ],
        },
      },
      "line one\nline two",
    );

    const raw = Buffer.from(reply.raw, "base64url").toString("utf8");
    expect(raw).toContain("To: a@example.com Bcc: evil@example.com");
    expect(raw).not.toContain("\r\nBcc:");
    expect(raw).toContain("Subject: re: Hello");
    expect(raw).not.toContain("In-Reply-To:");
    expect(raw.endsWith("line one\r\nline two")).toBe(true);
  });

  it("tolerates a draft already deleted when undoing", async () => {
    const { gmail, mocks } = asGmail({
      draftsDelete: vi.fn(async () => {
        throw Object.assign(new Error("Not Found"), { code: 404 });
      }),
    });

    await expect(
      createDraftReplyAction.undo!(
        { draftId: "draft_1" },
        contextWithGmail(gmail),
      ),
    ).resolves.toBeUndefined();
    expect(mocks.draftsDelete).toHaveBeenCalled();
  });
});

describe("gmail.get_attachments", () => {
  it("lists attachment metadata without a side effect", async () => {
    const { gmail } = asGmail({
      messagesGet: vi.fn(async () => ({
        data: messageFixture({
          parts: [
            {
              filename: "invoice.pdf",
              mimeType: "application/pdf",
              body: { size: 1234, attachmentId: "att_1" },
            },
            {
              filename: "photo.png",
              mimeType: "image/png",
              body: { size: 42, attachmentId: "att_2" },
            },
          ],
        }),
      })),
    });

    const result = await getAttachmentsAction.execute(
      { gmailId: "m1" },
      contextWithGmail(gmail),
    );

    expect(result.output).toEqual({
      attachments: [
        { filename: "invoice.pdf", mimeType: "application/pdf", size: 1234 },
        { filename: "photo.png", mimeType: "image/png", size: 42 },
      ],
    });
    expect(getAttachmentsAction.sideEffect).toBe(false);
  });
});

describe("gmail.search", () => {
  it("lists matching messages and fetches their headers", async () => {
    const messagesGet = vi.fn(async ({ id }: { id: string }) => ({
      data: {
        id,
        internalDate: String(Date.UTC(2026, 11, 15, 8, 0, 0)),
        snippet: `snippet for ${id}`,
        payload: {
          headers: [
            { name: "From", value: `Sender ${id} <${id}@example.com>` },
            { name: "Subject", value: `Subject ${id}` },
          ],
        },
      },
    }));
    const { gmail, mocks } = asGmail({
      messagesList: vi.fn(async () => ({
        data: { messages: [{ id: "a" }, { id: "b" }] },
      })),
      messagesGet,
    });

    const result = await searchAction.execute(
      { query: "from:example.com", max: 2 },
      contextWithGmail(gmail),
    );

    expect(mocks.messagesList).toHaveBeenCalledWith({
      userId: "me",
      q: "from:example.com",
      maxResults: 2,
      includeSpamTrash: false,
    });
    expect(result.output.messages).toEqual([
      {
        gmailId: "a",
        from: "Sender a <a@example.com>",
        subject: "Subject a",
        receivedAt: "2026-12-15T08:00:00.000Z",
        snippet: "snippet for a",
      },
      {
        gmailId: "b",
        from: "Sender b <b@example.com>",
        subject: "Subject b",
        receivedAt: "2026-12-15T08:00:00.000Z",
        snippet: "snippet for b",
      },
    ]);
  });
});
