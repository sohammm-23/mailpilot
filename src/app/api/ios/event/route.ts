/**
 * iPhone Shortcuts webhook. See `src/lib/ios/webhook.ts` for the full flow,
 * including the 20-second budget and the command response format.
 */
import { handleIosEvent } from "@/lib/ios/webhook";

export const maxDuration = 30;

export async function POST(request: Request): Promise<Response> {
  return handleIosEvent(request);
}
