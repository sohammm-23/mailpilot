import {
  google,
  type calendar_v3,
  type drive_v3,
  type gmail_v1,
  type sheets_v4,
} from "googleapis";

import { getGoogleClientForUser } from "@/lib/google/oauth";

/**
 * The Google API clients an integration step gets from
 * `await ctx.get<GoogleServices>("google")`.
 *
 * All clients share one authenticated OAuth2 client, so `googleapis`
 * refreshes the access token once per run and caches it on the client.
 */
export type GoogleServices = {
  gmail: gmail_v1.Gmail;
  calendar: calendar_v3.Calendar;
  sheets: sheets_v4.Sheets;
  drive: drive_v3.Drive;
};

/** Build Gmail, Calendar, Sheets and Drive clients for a user's refresh token. */
export async function createGoogleServices(
  userId: string,
): Promise<GoogleServices> {
  const auth = await getGoogleClientForUser(userId);
  return {
    gmail: google.gmail({ version: "v1", auth }),
    calendar: google.calendar({ version: "v3", auth }),
    sheets: google.sheets({ version: "v4", auth }),
    drive: google.drive({ version: "v3", auth }),
  };
}
