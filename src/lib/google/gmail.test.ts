import type { gmail_v1 } from "googleapis";
import { describe, expect, it, vi } from "vitest";

import {
  HistoryTooOldError,
  addLabelByName,
  archive,
  ensureLabelByName,
  getMessage,
  getMessageResource,
  getProfileHistoryId,
  listHistoryAdded,
  listMessageAttachments,
  listRecentMessageIds,
  markRead,
  modifyLabels,
  star,
  unstar,
} from "@/lib/google/gmail";

function b64(text: string): string {
  return Buffer.from(text, "utf8").toString("base64url");
}

type Mock = ReturnType<typeof vi.fn>;

function asGmail(overrides: {
  getProfile?: Mock;
  historyList?: Mock;
  messagesList?: Mock;
  messagesGet?: Mock;
  messagesModify?: Mock;
  labelsList?: Mock;
  labelsCreate?: Mock;
}): {
  gmail: gmail_v1.Gmail;
  mocks: Required<typeof overrides>;
} {
  const mocks = {
    getProfile: overrides.getProfile ?? vi.fn(),
    historyList: overrides.historyList ?? vi.fn(),
    messagesList: overrides.messagesList ?? vi.fn(),
    messagesGet: overrides.messagesGet ?? vi.fn(),
    messagesModify: overrides.messagesModify ?? vi.fn(),
    labelsList: overrides.labelsList ?? vi.fn(),
    labelsCreate: overrides.labelsCreate ?? vi.fn(),
  };

  const gmail = {
    users: {
      getProfile: mocks.getProfile,
      history: { list: mocks.historyList },
      messages: {
        list: mocks.messagesList,
        get: mocks.messagesGet,
        modify: mocks.messagesModify,
      },
      labels: { list: mocks.labelsList, create: mocks.labelsCreate },
    },
  } as unknown as gmail_v1.Gmail;

  return { gmail, mocks };
}

describe("getProfileHistoryId", () => {
  it("returns the historyId from the profile", async () => {
    const { gmail, mocks } = asGmail({
      getProfile: vi.fn(async () => ({
        data: { emailAddress: "me@example.com", historyId: "12345" },
      })),
    });

    await expect(getProfileHistoryId(gmail)).resolves.toBe("12345");
    expect(mocks.getProfile).toHaveBeenCalledWith({ userId: "me" });
  });

  it("throws when the response has no historyId", async () => {
    const { gmail } = asGmail({
      getProfile: vi.fn(async () => ({ data: {} })),
    });

    await expect(getProfileHistoryId(gmail)).rejects.toThrow(/historyId/);
  });
});

describe("listHistoryAdded", () => {
  it("pages through history, requests only messageAdded, and de-duplicates ids", async () => {
    const historyList = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          history: [
            {
              id: "200",
              messagesAdded: [{ message: { id: "a" } }, { message: { id: "b" } }],
            },
          ],
          historyId: "201",
          nextPageToken: "page-2",
        },
      })
      .mockResolvedValueOnce({
        data: {
          history: [
            {
              id: "202",
              messagesAdded: [{ message: { id: "b" } }, { message: { id: "c" } }],
            },
            { id: "203", messagesAdded: [{ message: { id: undefined } }] },
          ],
          historyId: "203",
        },
      });

    const { gmail } = asGmail({ historyList });

    await expect(listHistoryAdded(gmail, "200")).resolves.toEqual({
      messageIds: ["a", "b", "c"],
      newHistoryId: "203",
    });

    expect(historyList).toHaveBeenNthCalledWith(1, {
      userId: "me",
      startHistoryId: "200",
      historyTypes: ["messageAdded"],
      maxResults: 500,
      pageToken: undefined,
    });
    expect(historyList).toHaveBeenNthCalledWith(2, {
      userId: "me",
      startHistoryId: "200",
      historyTypes: ["messageAdded"],
      maxResults: 500,
      pageToken: "page-2",
    });
  });

  it("returns an empty list and the original historyId when nothing was added", async () => {
    const historyList = vi.fn(async () => ({
      data: { history: [], historyId: "300" },
    }));
    const { gmail } = asGmail({ historyList });

    await expect(listHistoryAdded(gmail, "200")).resolves.toEqual({
      messageIds: [],
      newHistoryId: "300",
    });
  });

  it("maps a 404 response to HistoryTooOldError", async () => {
    const notFound = Object.assign(new Error("Not Found"), { code: 404 });
    const historyList = vi.fn(async () => {
      throw notFound;
    });
    const { gmail } = asGmail({ historyList });

    await expect(listHistoryAdded(gmail, "1")).rejects.toBeInstanceOf(
      HistoryTooOldError,
    );
  });

  it("also recognises a 404 in response.status", async () => {
    const notFound = Object.assign(new Error("Gone"), {
      response: { status: 404 },
    });
    const { gmail } = asGmail({
      historyList: vi.fn(async () => {
        throw notFound;
      }),
    });

    await expect(listHistoryAdded(gmail, "1")).rejects.toBeInstanceOf(
      HistoryTooOldError,
    );
  });

  it("rethrows other errors untouched", async () => {
    const boom = Object.assign(new Error("boom"), { code: 500 });
    const { gmail } = asGmail({
      historyList: vi.fn(async () => {
        throw boom;
      }),
    });

    await expect(listHistoryAdded(gmail, "1")).rejects.toBe(boom);
  });
});

describe("listRecentMessageIds", () => {
  it("paginates until the requested number of ids is collected", async () => {
    const messagesList = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          messages: [{ id: "a" }, { id: "b" }],
          nextPageToken: "page-2",
        },
      })
      .mockResolvedValueOnce({
        data: { messages: [{ id: "c" }, { id: "d" }] },
      });

    const { gmail } = asGmail({ messagesList });

    await expect(listRecentMessageIds(gmail, 3)).resolves.toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(messagesList).toHaveBeenNthCalledWith(1, {
      userId: "me",
      maxResults: 3,
      pageToken: undefined,
      includeSpamTrash: false,
      labelIds: ["INBOX"],
    });
    expect(messagesList).toHaveBeenNthCalledWith(2, {
      userId: "me",
      maxResults: 1,
      pageToken: "page-2",
      includeSpamTrash: false,
      labelIds: ["INBOX"],
    });
  });

  it("returns nothing for a non-positive limit without calling Gmail", async () => {
    const { gmail, mocks } = asGmail({});

    await expect(listRecentMessageIds(gmail, 0)).resolves.toEqual([]);
    expect(mocks.messagesList).not.toHaveBeenCalled();
  });
});

describe("getMessage", () => {
  it("fetches with format=full and converts to EmailFacts", async () => {
    const messagesGet = vi.fn(async () => ({
      data: {
        id: "msg-9",
        threadId: "thread-9",
        internalDate: String(Date.UTC(2026, 1, 1)),
        snippet: "hello",
        labelIds: ["INBOX"],
        payload: {
          mimeType: "text/plain",
          headers: [
            { name: "From", value: "Ana <Ana@Example.com>" },
            { name: "To", value: "me@example.com" },
            { name: "Subject", value: "Hi" },
          ],
          body: { data: b64("Body text") },
        },
      },
    }));
    const { gmail } = asGmail({ messagesGet });

    const facts = await getMessage(gmail, "msg-9");

    expect(messagesGet).toHaveBeenCalledWith({
      userId: "me",
      id: "msg-9",
      format: "full",
    });
    expect(facts.fromAddress).toBe("ana@example.com");
    expect(facts.bodyText).toBe("Body text");
  });
});

describe("modifyLabels and action helpers", () => {
  it("sends add and remove label ids", async () => {
    const messagesModify = vi.fn(async () => ({ data: {} }));
    const { gmail } = asGmail({ messagesModify });

    await modifyLabels(gmail, "m1", { add: ["Label_1"], remove: ["INBOX"] });

    expect(messagesModify).toHaveBeenCalledWith({
      userId: "me",
      id: "m1",
      requestBody: { addLabelIds: ["Label_1"], removeLabelIds: ["INBOX"] },
    });
  });

  it("no-ops when there is nothing to change", async () => {
    const { gmail, mocks } = asGmail({});

    await modifyLabels(gmail, "m1", {});
    expect(mocks.messagesModify).not.toHaveBeenCalled();
  });

  it("star adds STARRED", async () => {
    const messagesModify = vi.fn(async () => ({ data: {} }));
    const { gmail } = asGmail({ messagesModify });

    await star(gmail, "m1");

    expect(messagesModify).toHaveBeenCalledWith({
      userId: "me",
      id: "m1",
      requestBody: { addLabelIds: ["STARRED"], removeLabelIds: [] },
    });
  });

  it("unstar removes STARRED", async () => {
    const messagesModify = vi.fn(async () => ({ data: {} }));
    const { gmail } = asGmail({ messagesModify });

    await unstar(gmail, "m1");

    expect(messagesModify).toHaveBeenCalledWith({
      userId: "me",
      id: "m1",
      requestBody: { addLabelIds: [], removeLabelIds: ["STARRED"] },
    });
  });

  it("archive removes INBOX", async () => {
    const messagesModify = vi.fn(async () => ({ data: {} }));
    const { gmail } = asGmail({ messagesModify });

    await archive(gmail, "m1");

    expect(messagesModify).toHaveBeenCalledWith({
      userId: "me",
      id: "m1",
      requestBody: { addLabelIds: [], removeLabelIds: ["INBOX"] },
    });
  });

  it("markRead removes UNREAD", async () => {
    const messagesModify = vi.fn(async () => ({ data: {} }));
    const { gmail } = asGmail({ messagesModify });

    await markRead(gmail, "m1");

    expect(messagesModify).toHaveBeenCalledWith({
      userId: "me",
      id: "m1",
      requestBody: { addLabelIds: [], removeLabelIds: ["UNREAD"] },
    });
  });
});

describe("addLabelByName", () => {
  it("reuses an existing user label regardless of case", async () => {
    const labelsList = vi.fn(async () => ({
      data: {
        labels: [
          { id: "SYSTEM", name: "INBOX", type: "system" },
          { id: "Label_7", name: "Recruiters", type: "user" },
        ],
      },
    }));
    const labelsCreate = vi.fn();
    const messagesModify = vi.fn(async () => ({ data: {} }));
    const { gmail } = asGmail({ labelsList, labelsCreate, messagesModify });

    await expect(addLabelByName(gmail, "m1", "recruiters")).resolves.toBe(
      "Label_7",
    );
    expect(labelsCreate).not.toHaveBeenCalled();
    expect(messagesModify).toHaveBeenCalledWith({
      userId: "me",
      id: "m1",
      requestBody: { addLabelIds: ["Label_7"], removeLabelIds: [] },
    });
  });

  it("creates the label when it does not exist", async () => {
    const labelsList = vi.fn(async () => ({ data: { labels: [] } }));
    const labelsCreate = vi.fn(async () => ({ data: { id: "Label_8" } }));
    const messagesModify = vi.fn(async () => ({ data: {} }));
    const { gmail } = asGmail({ labelsList, labelsCreate, messagesModify });

    await expect(addLabelByName(gmail, "m1", "Recruiters")).resolves.toBe(
      "Label_8",
    );
    expect(labelsCreate).toHaveBeenCalledWith({
      userId: "me",
      requestBody: {
        name: "Recruiters",
        labelListVisibility: "labelShow",
        messageListVisibility: "show",
      },
    });
    expect(messagesModify).toHaveBeenCalledWith({
      userId: "me",
      id: "m1",
      requestBody: { addLabelIds: ["Label_8"], removeLabelIds: [] },
    });
  });

  it("throws when creation returns no id", async () => {
    const { gmail } = asGmail({
      labelsList: vi.fn(async () => ({ data: { labels: [] } })),
      labelsCreate: vi.fn(async () => ({ data: {} })),
    });

    await expect(ensureLabelByName(gmail, "Recruiters")).rejects.toThrow(
      /Failed to create/,
    );
  });
});

describe("v2 integration helpers", () => {
  it("getMessageResource forwards the requested format and metadata headers", async () => {
    const messagesGet = vi.fn(async () => ({
      data: { id: "m1", labelIds: ["INBOX"] },
    }));
    const { gmail } = asGmail({ messagesGet });

    const message = await getMessageResource(gmail, "m1", "metadata", [
      "From",
      "Subject",
    ]);

    expect(message).toEqual({ id: "m1", labelIds: ["INBOX"] });
    expect(messagesGet).toHaveBeenCalledWith({
      userId: "me",
      id: "m1",
      format: "metadata",
      metadataHeaders: ["From", "Subject"],
    });
  });

  it("listMessageAttachments walks nested parts and ignores non-attachments", () => {
    const attachments = listMessageAttachments({
      payload: {
        mimeType: "multipart/mixed",
        body: { size: 0 },
        parts: [
          {
            mimeType: "text/plain",
            body: { data: "aGk" },
          },
          {
            filename: "invoice.pdf",
            mimeType: "application/pdf",
            partId: "1",
            body: { size: 123, attachmentId: "att_1" },
          },
          {
            mimeType: "multipart/related",
            parts: [
              {
                filename: "photo.png",
                mimeType: "image/png",
                partId: "2.1",
                body: { attachmentId: "att_2" },
              },
              { filename: "   ", mimeType: "text/plain" },
              { filename: "notes.txt", mimeType: "text/plain", body: {} },
            ],
          },
        ],
      },
    });

    expect(attachments).toEqual([
      {
        filename: "invoice.pdf",
        mimeType: "application/pdf",
        size: 123,
        attachmentId: "att_1",
        partId: "1",
      },
      {
        filename: "photo.png",
        mimeType: "image/png",
        size: 0,
        attachmentId: "att_2",
        partId: "2.1",
      },
      {
        filename: "notes.txt",
        mimeType: "text/plain",
        size: 0,
        attachmentId: null,
        partId: null,
      },
    ]);
  });

  it("listMessageAttachments returns nothing for a message without parts", () => {
    expect(listMessageAttachments({ id: "m1" })).toEqual([]);
  });
});
