"use client";

import { useState, useTransition } from "react";
import { Trash2Icon } from "lucide-react";
import { toast } from "sonner";

import {
  deleteAutomationAction,
  setAutomationEnabledAction,
  updateAutomationModeAction,
} from "@/app/(dashboard)/automations/actions";
import { IntegrationIcon } from "@/components/integrations/integration-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

const MODE_ITEMS = {
  suggest: "Suggest",
  approve: "Ask first",
  auto: "Auto",
} as const;

type Mode = keyof typeof MODE_ITEMS;

const MODE_BADGE: Record<Mode, { label: string; className: string }> = {
  suggest: {
    label: "Suggest",
    className: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
  },
  approve: {
    label: "Ask first",
    className: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  },
  auto: {
    label: "Auto",
    className: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  },
};

export type AutomationCardProps = {
  id: string;
  name: string;
  description: string;
  mode: Mode;
  enabled: boolean;
  /** v2 presentation metadata. */
  triggerTitle?: string | null;
  triggerType?: string | null;
  stepCount?: number;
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
}: AutomationCardProps) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  const badge = MODE_BADGE[mode];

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

  function handleMode(next: Mode) {
    startTransition(async () => {
      const result = await updateAutomationModeAction({ id, mode: next });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(`Mode set to ${MODE_ITEMS[next]}`);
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
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="text-base">{name}</CardTitle>
              <Badge variant="outline" className={badge.className}>
                {badge.label}
              </Badge>
              {!enabled ? (
                <Badge variant="outline" className="text-muted-foreground">
                  Paused
                </Badge>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-3">
            <Select
              items={MODE_ITEMS}
              value={mode}
              onValueChange={(value) => {
                if (value) handleMode(value);
              }}
              disabled={isPending}
            >
              <SelectTrigger
                size="sm"
                aria-label={`Mode for ${name}`}
                className="w-32"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="suggest">Suggest</SelectItem>
                <SelectItem value="approve">Ask first</SelectItem>
                <SelectItem value="auto">Auto</SelectItem>
              </SelectContent>
            </Select>

            <div className="flex items-center gap-2">
              <Label
                htmlFor={`enabled-${id}`}
                className="text-xs text-muted-foreground"
              >
                {enabled ? "Enabled" : "Off"}
              </Label>
              <Switch
                id={`enabled-${id}`}
                checked={enabled}
                onCheckedChange={handleToggle}
                disabled={isPending}
              />
            </div>

            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`Delete ${name}`}
              onClick={() => setConfirmOpen(true)}
              disabled={isPending}
            >
              <Trash2Icon />
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="flex flex-col gap-2">
        {triggerTitle ? (
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <IntegrationIcon id={triggerType?.split(".")[0] ?? "core"} />
            <span className="text-foreground/80">{triggerTitle}</span>
            {typeof stepCount === "number" ? (
              <span>
                · {stepCount} step{stepCount === 1 ? "" : "s"}
              </span>
            ) : null}
          </div>
        ) : null}
        <p className="text-sm text-muted-foreground">{description}</p>
      </CardContent>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete this automation?</DialogTitle>
            <DialogDescription>
              &ldquo;{name}&rdquo; will stop running. Actions it already took
              stay in your Activity log and can still be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmOpen(false)}
              disabled={isPending}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handleDelete}
              disabled={isPending}
            >
              {isPending ? "Deleting…" : "Delete automation"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
