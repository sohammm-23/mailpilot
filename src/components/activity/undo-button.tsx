"use client";

import { useTransition } from "react";
import { toast } from "sonner";

import { undoActivityAction } from "@/app/(dashboard)/activity/actions";
import { Button } from "@/components/ui/button";

export function UndoButton({ actionLogId }: { actionLogId: string }) {
  const [isPending, startTransition] = useTransition();

  function handleUndo() {
    startTransition(async () => {
      try {
        const result = await undoActivityAction({ actionLogId });
        if (!result.ok) {
          toast.error(result.error);
          return;
        }
        toast.success(
          result.data.alreadyUndone ? "Already undone" : "Action undone",
        );
      } catch {
        toast.error("Could not undo that action. Please try again.");
      }
    });
  }

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={handleUndo}
      disabled={isPending}
    >
      {isPending ? "Undoing…" : "Undo"}
    </Button>
  );
}
