/**
 * Registered integrations (orchestrator-owned). Adding an integration here makes
 * its triggers/actions available to the compiler catalog and the runner.
 */
import type { Integration } from "@/lib/workflow/types";

import { aiIntegration } from "./ai";
import { calendarIntegration } from "./calendar";
import { coreIntegration } from "./core";
import { gmailIntegration } from "./gmail";

export const integrations: Integration[] = [
  coreIntegration,
  aiIntegration,
  gmailIntegration,
  calendarIntegration,
];
