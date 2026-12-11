import type { Integration } from "@/lib/workflow/types";

import { sheetsActions } from "./actions";
import { sheetsTriggers } from "./triggers";

/**
 * Google Sheets integration (id `sheets`, Google connection).
 *
 * Privacy: only the `drive.file` scope is granted, so the app can only reach
 * spreadsheets it created. Sheets are addressed by a friendly name and the
 * name -> id mapping is stored per user.
 */
export const sheetsIntegration: Integration = {
  id: "sheets",
  title: "Google Sheets",
  description:
    "Log rows, look up and update rows, and summarise columns in spreadsheets mailpilot creates in your Drive. " +
    "The expense convention is the \"Expenses\" sheet with Date, Merchant, Category, Amount, Currency, Source and Note columns.",
  connection: "google",
  triggers: sheetsTriggers,
  actions: sheetsActions,
  limitations: [
    "Can only access spreadsheets mailpilot created (privacy: drive.file scope).",
    "Cannot open or edit spreadsheets you created outside mailpilot.",
    "Cannot delete rows or sheets; undo clears values and leaves an empty row.",
  ],
};
