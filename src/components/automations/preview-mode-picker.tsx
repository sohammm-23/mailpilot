"use client";

import { useState } from "react";

import {
  ModeSegmented,
  type AutomationMode,
} from "@/components/automations/mode-segmented";

/** Interactive mode picker for the dev design preview. */
export function PreviewModePicker({
  initial = "suggest",
}: {
  initial?: AutomationMode;
}) {
  const [mode, setMode] = useState<AutomationMode>(initial);
  return <ModeSegmented value={mode} onChange={setMode} />;
}
