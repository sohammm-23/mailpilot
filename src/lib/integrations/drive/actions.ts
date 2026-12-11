import type { drive_v3, gmail_v1 } from "googleapis";
import { z } from "zod";

import { getMessageResource, listMessageAttachments } from "@/lib/google/gmail";
import type {
  ActionDef,
  FieldSpec,
  JsonObject,
  StepContext,
  StepResult,
} from "@/lib/workflow/types";

import {
  normalizeFolderName,
  readDriveFolder,
  writeDriveFolder,
  type DriveFolder,
} from "./store";

const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
const MAX_TEXT_BYTES = 5 * 1024 * 1024;
const DRIVE_FILE_URL = (fileId: string) =>
  `https://drive.google.com/file/d/${fileId}/view`;
const DRIVE_FOLDER_URL = (folderId: string) =>
  `https://drive.google.com/drive/folders/${folderId}`;

/** Executables are never saved, even when a Gmail message carries them. */
const BLOCKED_EXTENSIONS = new Set([
  "exe",
  "js",
  "mjs",
  "cjs",
  "bat",
  "cmd",
  "com",
  "msi",
  "scr",
  "ps1",
  "vbs",
  "vbe",
  "jar",
  "sh",
  "app",
  "pif",
  "gadget",
  "wsf",
  "lnk",
  "reg",
  "dll",
]);

const folderField: FieldSpec = {
  name: "folder",
  type: "string",
  description:
    'Optional Drive folder name, e.g. "Receipts" (literal). Created if missing.',
  literalOnly: true,
};

const folderSchema = z
  .string()
  .min(1)
  .max(100)
  .describe('Optional Drive folder name, e.g. "Receipts"');

type GoogleDrive = drive_v3.Drive;
type GoogleGmail = gmail_v1.Gmail;

async function servicesFrom(
  ctx: StepContext,
): Promise<{ drive: GoogleDrive; gmail: GoogleGmail }> {
  return ctx.get<{ drive: GoogleDrive; gmail: GoogleGmail }>("google");
}

function isNotFound(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const candidate = error as {
    code?: unknown;
    status?: unknown;
    response?: { status?: unknown };
  };
  return [candidate.code, candidate.status, candidate.response?.status].some(
    (value) => Number(value) === 404,
  );
}

/** Strip path separators and Drive-unsafe characters from a file name. */
export function safeFileName(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/\s+/g, " ")
    .slice(0, 200)
    .trim();
  return cleaned || "attachment";
}

/** Case-insensitive extension guard (`.exe`, `.js`, `.bat`, ...). */
export function isBlockedExecutable(name: string): boolean {
  const match = /\.([a-z0-9]+)$/i.exec(name.trim());
  return match ? BLOCKED_EXTENSIONS.has(match[1].toLowerCase()) : false;
}

async function ensureFolder(
  drive: GoogleDrive,
  userId: string,
  name: string,
): Promise<{ folder: DriveFolder; created: boolean }> {
  const trimmed = normalizeFolderName(name);
  const existing = await readDriveFolder(userId, trimmed);

  if (existing) {
    try {
      const res = await drive.files.get({
        fileId: existing.folderId,
        fields: "id,trashed",
      });
      if (res.data.trashed !== true) return { folder: existing, created: false };
    } catch (error) {
      if (!isNotFound(error)) throw error;
    }
  }

  const res = await drive.files.create({
    requestBody: {
      name: trimmed,
      mimeType: "application/vnd.google-apps.folder",
    },
    fields: "id,webViewLink",
  });

  const folderId = res.data.id;
  if (!folderId) throw new Error(`Failed to create Drive folder "${trimmed}"`);

  const folder: DriveFolder = {
    folderId,
    name: trimmed,
    url: res.data.webViewLink ?? DRIVE_FOLDER_URL(folderId),
  };
  await writeDriveFolder(userId, trimmed, folder);
  return { folder, created: true };
}

async function trashFile(
  drive: GoogleDrive,
  payload: JsonObject,
): Promise<void> {
  const fileId = payload.fileId;
  if (typeof fileId !== "string" || fileId.length === 0) {
    throw new Error("Undo payload is missing the Drive file id");
  }
  try {
    await drive.files.update({
      fileId,
      requestBody: { trashed: true },
    });
  } catch (error) {
    // Already removed by the user: undo is complete.
    if (!isNotFound(error)) throw error;
  }
}

// ---------------------------------------------------------------------------
// drive.create_folder
// ---------------------------------------------------------------------------

export const createFolderInputSchema = z.object({
  name: z.string().min(1).max(100).describe("Folder name, e.g. Receipts"),
});

export type CreateFolderInput = z.infer<typeof createFolderInputSchema>;

export type CreateFolderOutput = {
  folderId: string;
  name: string;
  url: string;
  created: boolean;
};

export const createFolderAction: ActionDef<
  CreateFolderInput,
  CreateFolderOutput
> = {
  type: "drive.create_folder",
  title: "Create a Drive folder",
  description:
    "Creates a folder in your Drive, or reuses the folder mailpilot already made with that name (idempotent). Folders are kept when an automation is undone.",
  inputSchema: createFolderInputSchema,
  inputFields: [
    {
      name: "name",
      type: "string",
      description: "Folder name, e.g. Receipts (literal)",
      required: true,
      literalOnly: true,
    },
  ],
  outputFields: [
    { name: "folderId", type: "string", description: "Drive folder id", required: true },
    { name: "name", type: "string", description: "Folder name", required: true },
    { name: "url", type: "url", description: "Drive folder URL", required: true },
    { name: "created", type: "boolean", description: "False when the folder already existed", required: true },
  ],
  sideEffect: true,
  undoable: false,
  examples: ["create a Receipts folder in my Drive"],
  async execute(input, ctx): Promise<StepResult<CreateFolderOutput>> {
    const { drive } = await servicesFrom(ctx);
    const { folder, created } = await ensureFolder(drive, ctx.userId, input.name);
    return {
      output: { ...folder, created },
      summary: created
        ? `created Drive folder "${folder.name}"`
        : `Drive folder "${folder.name}" already exists`,
    };
  },
};

// ---------------------------------------------------------------------------
// drive.save_text_file
// ---------------------------------------------------------------------------

export const saveTextFileInputSchema = z.object({
  name: z.string().min(1).max(200).describe("File name, e.g. `weekly-summary.txt`"),
  content: z
    .string()
    .max(MAX_TEXT_BYTES)
    .describe("Plain-text file contents"),
  folder: folderSchema.optional(),
});

export type SaveTextFileInput = z.infer<typeof saveTextFileInputSchema>;

export type SaveTextFileOutput = {
  fileId: string;
  name: string;
  url: string;
};

export const saveTextFileAction: ActionDef<
  SaveTextFileInput,
  SaveTextFileOutput
> = {
  type: "drive.save_text_file",
  title: "Save a text file to Drive",
  description:
    "Uploads plain text (for example an AI summary) to your Drive, optionally inside a folder mailpilot created. Undo trashes the file.",
  inputSchema: saveTextFileInputSchema,
  inputFields: [
    {
      name: "name",
      type: "string",
      description: "File name, e.g. `weekly-summary.txt`",
      required: true,
    },
    {
      name: "content",
      type: "string",
      description: "Plain-text file contents",
      required: true,
    },
    folderField,
  ],
  outputFields: [
    { name: "fileId", type: "string", description: "Created Drive file id", required: true },
    { name: "name", type: "string", description: "File name", required: true },
    { name: "url", type: "url", description: "Drive file URL", required: true },
  ],
  sideEffect: true,
  undoable: true,
  examples: ["save a weekly summary to my Drive"],
  async execute(input, ctx): Promise<StepResult<SaveTextFileOutput>> {
    const { drive } = await servicesFrom(ctx);
    const folder = input.folder
      ? (await ensureFolder(drive, ctx.userId, input.folder)).folder
      : null;

    const name = safeFileName(input.name);
    const res = await drive.files.create({
      requestBody: {
        name,
        mimeType: "text/plain",
        ...(folder ? { parents: [folder.folderId] } : {}),
      },
      media: {
        mimeType: "text/plain",
        body: Buffer.from(input.content, "utf8"),
      },
      fields: "id,webViewLink",
    });

    const fileId = res.data.id;
    if (!fileId) throw new Error("Drive file create response did not include an id");

    return {
      output: {
        fileId,
        name,
        url: res.data.webViewLink ?? DRIVE_FILE_URL(fileId),
      },
      summary: `saved "${name}" to Drive`,
      undoPayload: { fileId },
    };
  },
  async undo(payload, ctx) {
    const { drive } = await servicesFrom(ctx);
    await trashFile(drive, payload);
  },
};

// ---------------------------------------------------------------------------
// drive.save_attachment
// ---------------------------------------------------------------------------

export const saveAttachmentInputSchema = z.object({
  gmailId: z
    .string()
    .min(1)
    .describe("Gmail message id, usually `{{trigger.gmailId}}`"),
  attachmentName: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe("Filename to pick when the email has several attachments"),
  folder: folderSchema.optional(),
});

export type SaveAttachmentInput = z.infer<typeof saveAttachmentInputSchema>;

export type SaveAttachmentOutput = {
  fileId: string;
  name: string;
  url: string;
  size: number;
};

export const saveAttachmentAction: ActionDef<
  SaveAttachmentInput,
  SaveAttachmentOutput
> = {
  type: "drive.save_attachment",
  title: "Save an email attachment to Drive",
  description:
    "Downloads one Gmail attachment and uploads it to your Drive (max 20 MB). Executables (.exe, .js, .bat, ...) are refused. Undo trashes the uploaded file.",
  inputSchema: saveAttachmentInputSchema,
  inputFields: [
    {
      name: "gmailId",
      type: "string",
      description: "Gmail message id, usually `{{trigger.gmailId}}`",
      required: true,
    },
    {
      name: "attachmentName",
      type: "string",
      description: "Filename to pick when the email has several attachments",
    },
    folderField,
  ],
  outputFields: [
    { name: "fileId", type: "string", description: "Uploaded Drive file id", required: true },
    { name: "name", type: "string", description: "Uploaded file name", required: true },
    { name: "url", type: "url", description: "Drive file URL", required: true },
    { name: "size", type: "number", description: "File size in bytes", required: true },
  ],
  sideEffect: true,
  undoable: true,
  examples: ["save invoice attachments to my Receipts folder"],
  async execute(input, ctx): Promise<StepResult<SaveAttachmentOutput>> {
    const { drive, gmail } = await servicesFrom(ctx);
    const message = await getMessageResource(gmail, input.gmailId, "full");
    const attachments = listMessageAttachments(message).filter(
      (attachment) => attachment.attachmentId,
    );

    if (attachments.length === 0) {
      throw new Error("The email has no downloadable attachments");
    }

    const wanted = input.attachmentName?.trim().toLowerCase();
    const attachment = wanted
      ? attachments.find(
          (candidate) => candidate.filename.trim().toLowerCase() === wanted,
        )
      : attachments.length === 1
        ? attachments[0]
        : undefined;

    if (!attachment) {
      const names = attachments.map((candidate) => candidate.filename).join(", ");
      throw new Error(
        wanted
          ? `No attachment named "${input.attachmentName}" was found. Available: ${names}`
          : `The email has several attachments; name one of: ${names}`,
      );
    }

    if (isBlockedExecutable(attachment.filename)) {
      throw new Error(
        `Refusing to save executable attachment "${attachment.filename}"`,
      );
    }
    if (attachment.size > MAX_ATTACHMENT_BYTES) {
      throw new Error(
        `Attachment "${attachment.filename}" is larger than the 20 MB limit`,
      );
    }

    const downloaded = await gmail.users.messages.attachments.get({
      userId: "me",
      messageId: input.gmailId,
      id: attachment.attachmentId ?? undefined,
    });
    const data = downloaded.data.data;
    if (!data) {
      throw new Error(`Attachment "${attachment.filename}" had no content`);
    }

    const buffer = Buffer.from(data, "base64url");
    if (buffer.length > MAX_ATTACHMENT_BYTES) {
      throw new Error(
        `Attachment "${attachment.filename}" is larger than the 20 MB limit`,
      );
    }

    const folder = input.folder
      ? (await ensureFolder(drive, ctx.userId, input.folder)).folder
      : null;
    const name = safeFileName(attachment.filename);
    const mimeType = attachment.mimeType || "application/octet-stream";

    const res = await drive.files.create({
      requestBody: {
        name,
        mimeType,
        ...(folder ? { parents: [folder.folderId] } : {}),
      },
      media: { mimeType, body: buffer },
      fields: "id,webViewLink",
    });

    const fileId = res.data.id;
    if (!fileId) throw new Error("Drive file create response did not include an id");

    return {
      output: {
        fileId,
        name,
        url: res.data.webViewLink ?? DRIVE_FILE_URL(fileId),
        size: buffer.length,
      },
      summary: `saved attachment "${name}" to Drive`,
      undoPayload: { fileId },
    };
  },
  async undo(payload, ctx) {
    const { drive } = await servicesFrom(ctx);
    await trashFile(drive, payload);
  },
};

export const driveActions: ActionDef[] = [
  createFolderAction,
  saveTextFileAction,
  saveAttachmentAction,
];
