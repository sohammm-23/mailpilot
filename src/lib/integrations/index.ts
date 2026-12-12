/**
 * Registered integrations (orchestrator-owned). Adding an integration here makes
 * its triggers/actions available to the compiler catalog and the runner.
 */
import type { Integration } from "@/lib/workflow/types";

import { aiIntegration } from "./ai";
import { calendarIntegration } from "./calendar";
import { coreIntegration } from "./core";
import { driveIntegration } from "./drive";
import { feedsIntegration } from "./feeds";
import { gmailIntegration } from "./gmail";
import { iosIntegration } from "./ios";
import { marketsIntegration } from "./markets";
import { pushIntegration } from "./push";
import { scheduleIntegration } from "./schedule";
import { sheetsIntegration } from "./sheets";
import { youtubeIntegration } from "./youtube";

export const integrations: Integration[] = [
  coreIntegration,
  aiIntegration,
  gmailIntegration,
  calendarIntegration,
  pushIntegration,
  scheduleIntegration,
  iosIntegration,
  youtubeIntegration,
  feedsIntegration,
  sheetsIntegration,
  driveIntegration,
  marketsIntegration,
];
