import type { Integration } from "@/lib/workflow/types";

import { driveActions } from "./actions";

/**
 * Google Drive integration (id `drive`, Google connection).
 *
 * Privacy: only the `drive.file` scope is granted. The app can create folders
 * and files and later trash them, but it cannot browse the rest of the Drive.
 */
export const driveIntegration: Integration = {
  id: "drive",
  title: "Google Drive",
  description:
    "Create folders and save text files or email attachments to your Drive. Files are organised by the folder names you choose.",
  connection: "google",
  triggers: [],
  actions: driveActions,
  limitations: [
    "Can only access files mailpilot created (privacy: drive.file scope).",
    "Cannot browse, read or move your existing Drive files.",
    "Cannot delete files; undo moves app-created files to the trash.",
    "Does not save executable attachments (.exe, .js, .bat, ...).",
  ],
};
