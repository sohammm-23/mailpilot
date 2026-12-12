"use client";

import { useOptimistic, useState, useTransition } from "react";
import { Trash2Icon } from "lucide-react";
import { toast } from "sonner";

import {
  deleteAutomationAction,
  setAutomationEnabledAction,
  updateAutomationModeAction,
} from "@/app/(dashboard)/automations/actions";
import {
  ModeSegmented,
  type AutomationMode,
} from "@/components/automations/mode-segmented";
import { MiniRoute, type MiniRouteStep } from "@/components/route-line";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";

const MODE_LABEL: Record<AutomationMode, string> = {
  suggest: "Suggest",
  approve: "Ask first",
  auto: "Auto",
};

export type AutomationCardProps = {
  id: string;
  name: string;
  description: string;
  mode: AutomationMode;
  enabled: boolean;
  /** v2 presentation metadata. */
  triggerTitle?: string | null;
  triggerType?: string | null;
  stepCount?: number;
  steps?: MiniRouteStep[];
};

export function AutomationCard({
  id,
  name,
  description,
  mode,
  enabled,
  triggerTitle,
  triggerType,
  stepCount,
  steps = [],
}: AutomationCardProps) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [modeValue, setModeValue] = useOptimistic(mode);
  const [isPending, startTransition] = useTransition();

  function handleToggle(next: boolean) {
    startTransition(async () => {
      const result = await setAutomationEnabledAction({ id, enabled: next });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(next ? "Automation enabled" : "Automation paused");
    });
  }

  function handleMode(next: AutomationMode) {
    startTransition(async () => {
      setModeValue(next);
      const result = await updateAutomationModeAction({ id, mode: next });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(`Mode set to ${MODE_LABEL[next]}`);
    });
  }

  function handleDelete() {
    startTransition(async () => {
      const result = await deleteAutomationAction({ id });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      setConfirmOpen(false);
      toast.success("Automation deleted");
    });
  }

  return (
    <article className="group/card border-b border-hairline py-5 first:pt-0 last:border-b-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          <h3 className="font-display text-xl leading-snug tracking-tight">
            {name}
            {!enabled ? (
              <span className="ml-2 align-middle font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
                Paused
              </span>
            ) : null}
          </h3>
          {triggerTitle ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <MiniRoute
                triggerType={triggerType ?? "core"}
                steps={steps}
                live
              />
              <span className="font-mono text-[10px] text-muted-foreground">
                {triggerTitle}
                {typeof stepCount === "number"
                  ? ` · ${stepCount} step${stepCount === 1 ? "" : "s"}`
                  : ""}
              </span>
            </div>
          ) : null}
          <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">
            {description}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <ModeSegmented
            value={modeValue}
            onChange={handleMode}
            disabled={isPending}
            label={`Mode for ${name}`}
          />

          <div className="flex items-center gap-2">
            <Label
              htmlFor={`enabled-${id}`}
              className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground"
            >
              {enabled ? "On" : "Off"}
            </Label>
            <Switch
              id={`enabled-${id}`}
              checked={enabled}
              onCheckedChange={handleToggle}
              disabled={isPending}
              aria-label={`${enabled ? "Pause" : "Enable"} ${name}`}
            />
          </div>

          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={`Delete ${name}`}
            onClick={() => setConfirmOpen(true)}
            disabled={isPending}
            className="size-10 text-muted-foreground hover:text-destructive sm:size-7"
          >
            <Trash2Icon />
          </Button>
        </div>
      </div>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this automation?</AlertDialogTitle>
            <AlertDialogDescription>
              &ldquo;{name}&rdquo; will stop running. Actions it already took
              stay in Activity and can still be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={handleDelete}
              disabled={isPending}
            >
              {isPending ? "Deleting…" : "Delete automation"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </article>
  );
}
