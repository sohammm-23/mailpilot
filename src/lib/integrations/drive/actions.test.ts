import type { drive_v3, gmail_v1 } from "googleapis";
import { describe, expect, it, vi } from "vitest";

import type { StepContext } from "@/lib/workflow/types";

const storeMocks = vi.hoisted(() => ({
  readDriveFolder: vi.fn(),
  writeDriveFolder: vi.fn(),
  normalizeFolderName: (name: string) => name.trim(),
  driveFolderKey: vi.fn(),
}));

vi.mock("./store", () => storeMocks);

import {
  createFolderAction,
  isBlockedExecutable,
  saveAttachmentAction,
  saveTextFileAction,
  safeFileName,
} from "./actions";

type DriveMocks = {
  filesGet: ReturnType<typeof vi.fn>;
  filesCreate: ReturnType<typeof vi.fn>;
  filesUpdate: ReturnType<typeof vi.fn>;
};

function driveHarness(): { drive: drive_v3.Drive; mocks: DriveMocks } {
  const mocks: DriveMocks = {
    filesGet: vi.fn(),
    filesCreate: vi.fn(),
    filesUpdate: vi.fn(),
  };
  const drive = {
    files: {
      get: mocks.filesGet,
      create: mocks.filesCreate,
      update: mocks.filesUpdate,
    },
  } as unknown as drive_v3.Drive;
  return { drive, mocks };
}

type GmailMocks = {
  messagesGet: ReturnType<typeof vi.fn>;
  attachmentsGet: ReturnType<typeof vi.fn>;
};

function gmailHarness(): { gmail: gmail_v1.Gmail; mocks: GmailMocks } {
  const mocks: GmailMocks = {
    messagesGet: vi.fn(),
    attachmentsGet: vi.fn(),
  };
  const gmail = {
    users: {
      messages: {
        get: mocks.messagesGet,
        attachments: { get: mocks.attachmentsGet },
      },
    },
  } as unknown as gmail_v1.Gmail;
  return { gmail, mocks };
}

function contextWith(
  drive: drive_v3.Drive,
  gmail: gmail_v1.Gmail = gmailHarness().gmail,
): StepContext {
  return {
    userId: "user-1",
    automationId: "auto-1",
    eventId: "event-1",
    getLlm: () => Promise.reject(new Error("no LLM in tests")),
    get: async <T,>(connection: string): Promise<T> => {
      if (connection !== "google") throw new Error("unexpected connection");
      return { drive, gmail } as T;
    },
    now: () => new Date("2026-12-15T12:00:00Z"),
    dryRun: false,
  };
}

function attachmentMessage(parts: gmail_v1.Schema$MessagePart[]) {
  return { id: "msg-1", payload: { parts, headers: [] } };
}

describe("drive.create_folder", () => {
  it("reuses the folder mailpilot already created with that name", async () => {
    storeMocks.readDriveFolder.mockResolvedValue({
      folderId: "folder-1",
      name: "Receipts",
      url: "https://drive.google.com/drive/folders/folder-1",
    });
    const { drive, mocks } = driveHarness();
    mocks.filesGet.mockResolvedValue({ data: { id: "folder-1", trashed: false } });

    const result = await createFolderAction.execute(
      { name: "Receipts" },
      contextWith(drive),
    );

    expect(mocks.filesCreate).not.toHaveBeenCalled();
    expect(result.output.created).toBe(false);
    expect(result.output.folderId).toBe("folder-1");
  });

  it("creates and stores the folder on first use", async () => {
    storeMocks.readDriveFolder.mockResolvedValue(null);
    const { drive, mocks } = driveHarness();
    mocks.filesCreate.mockResolvedValue({
      data: {
        id: "folder-1",
        webViewLink: "https://drive.google.com/drive/folders/folder-1",
      },
    });

    const result = await createFolderAction.execute(
      { name: "Receipts" },
      contextWith(drive),
    );

    expect(mocks.filesCreate).toHaveBeenCalledWith({
      requestBody: {
        name: "Receipts",
        mimeType: "application/vnd.google-apps.folder",
      },
      fields: "id,webViewLink",
    });
    expect(storeMocks.writeDriveFolder).toHaveBeenCalledWith(
      "user-1",
      "Receipts",
      {
        folderId: "folder-1",
        name: "Receipts",
        url: "https://drive.google.com/drive/folders/folder-1",
      },
    );
    expect(result.output.created).toBe(true);
  });
});

describe("drive.save_text_file", () => {
  it("uploads text and undo trashes the created file", async () => {
    const { drive, mocks } = driveHarness();
    mocks.filesCreate.mockResolvedValue({
      data: { id: "file-1", webViewLink: "https://drive.google.com/file/d/file-1/view" },
    });

    const result = await saveTextFileAction.execute(
      { name: "summary.txt", content: "hello" },
      contextWith(drive),
    );

    expect(mocks.filesCreate).toHaveBeenCalledWith({
      requestBody: { name: "summary.txt", mimeType: "text/plain" },
      media: { mimeType: "text/plain", body: Buffer.from("hello", "utf8") },
      fields: "id,webViewLink",
    });
    expect(result.output).toEqual({
      fileId: "file-1",
      name: "summary.txt",
      url: "https://drive.google.com/file/d/file-1/view",
    });

    await saveTextFileAction.undo!(result.undoPayload!, contextWith(drive));
    expect(mocks.filesUpdate).toHaveBeenCalledWith({
      fileId: "file-1",
      requestBody: { trashed: true },
    });
  });
});

describe("drive.save_attachment guards", () => {
  it("refuses attachments over the 20 MB cap before downloading", async () => {
    const { drive } = driveHarness();
    const { gmail, mocks } = gmailHarness();
    mocks.messagesGet.mockResolvedValue({
      data: attachmentMessage([
        {
          filename: "statement.pdf",
          mimeType: "application/pdf",
          body: { attachmentId: "att-1", size: 21 * 1024 * 1024 },
        },
      ]),
    });

    await expect(
      saveAttachmentAction.execute(
        { gmailId: "msg-1" },
        contextWith(drive, gmail),
      ),
    ).rejects.toThrow(/20 MB/);
    expect(mocks.attachmentsGet).not.toHaveBeenCalled();
  });

  it("refuses executable attachments", async () => {
    const { drive } = driveHarness();
    const { gmail, mocks } = gmailHarness();
    mocks.messagesGet.mockResolvedValue({
      data: attachmentMessage([
        {
          filename: "setup.exe",
          mimeType: "application/x-msdownload",
          body: { attachmentId: "att-1", size: 1000 },
        },
      ]),
    });

    await expect(
      saveAttachmentAction.execute(
        { gmailId: "msg-1" },
        contextWith(drive, gmail),
      ),
    ).rejects.toThrow(/executable/);
    expect(mocks.attachmentsGet).not.toHaveBeenCalled();
  });

  it("names the available attachments when several exist", async () => {
    const { drive } = driveHarness();
    const { gmail, mocks } = gmailHarness();
    mocks.messagesGet.mockResolvedValue({
      data: attachmentMessage([
        { filename: "a.pdf", mimeType: "application/pdf", body: { attachmentId: "a", size: 10 } },
        { filename: "b.pdf", mimeType: "application/pdf", body: { attachmentId: "b", size: 10 } },
      ]),
    });

    await expect(
      saveAttachmentAction.execute(
        { gmailId: "msg-1" },
        contextWith(drive, gmail),
      ),
    ).rejects.toThrow(/several attachments.*a\.pdf, b\.pdf/);
  });
});

describe("drive.save_attachment upload", () => {
  it("downloads the chosen attachment and uploads it to the folder", async () => {
    storeMocks.readDriveFolder.mockResolvedValue(null);
    const { drive, mocks } = driveHarness();
    mocks.filesCreate
      .mockResolvedValueOnce({
        data: { id: "folder-1", webViewLink: "https://drive.google.com/drive/folders/folder-1" },
      })
      .mockResolvedValueOnce({
        data: { id: "file-1", webViewLink: "https://drive.google.com/file/d/file-1/view" },
      });
    const { gmail, mocks: gmailMocks } = gmailHarness();
    gmailMocks.messagesGet.mockResolvedValue({
      data: attachmentMessage([
        {
          filename: "invoice.pdf",
          mimeType: "application/pdf",
          body: { attachmentId: "att-1", size: 3 },
        },
      ]),
    });
    gmailMocks.attachmentsGet.mockResolvedValue({
      data: { data: Buffer.from("pdf", "utf8").toString("base64url") },
    });

    const result = await saveAttachmentAction.execute(
      { gmailId: "msg-1", folder: "Receipts" },
      contextWith(drive, gmail),
    );

    expect(gmailMocks.attachmentsGet).toHaveBeenCalledWith({
      userId: "me",
      messageId: "msg-1",
      id: "att-1",
    });
    expect(mocks.filesCreate).toHaveBeenLastCalledWith({
      requestBody: {
        name: "invoice.pdf",
        mimeType: "application/pdf",
        parents: ["folder-1"],
      },
      media: { mimeType: "application/pdf", body: Buffer.from("pdf", "utf8") },
      fields: "id,webViewLink",
    });
    expect(result.output.size).toBe(3);
  });
});

describe("drive filename helpers", () => {
  it("sanitises unsafe characters and blocks executable extensions", () => {
    expect(safeFileName("a/b:c.txt")).toBe("a_b_c.txt");
    expect(safeFileName("   ")).toBe("attachment");
    expect(isBlockedExecutable("setup.EXE")).toBe(true);
    expect(isBlockedExecutable("notes.txt")).toBe(false);
  });
});
