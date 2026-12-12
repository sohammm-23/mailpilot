"use client";

import { useTransition } from "react";
import { toast } from "sonner";

import {
  approveAction,
  rejectAction,
} from "@/app/(dashboard)/approvals/actions";
import { Button } from "@/components/ui/button";

export function ApprovalButtons({ actionLogId }: { actionLogId: string }) {
  const [isApproving, startApprove] = useTransition();
  const [isRejecting, startReject] = useTransition();
  const busy = isApproving || isRejecting;

  function handleApprove() {
    startApprove(async () => {
      try {
        const result = await approveAction({ actionLogId });
        if (!result.ok) {
          toast.error(result.error);
          return;
        }
        if (result.data.status === "failed") {
          toast.error(result.data.error ?? "The action failed.");
          return;
        }
        toast.success("Approved and done");
      } catch {
        toast.error("Could not approve that action. Please try again.");
      }
    });
  }

  function handleReject() {
    startReject(async () => {
      try {
        const result = await rejectAction({ actionLogId });
        if (!result.ok) {
          toast.error(result.error);
          return;
        }
        toast.success("Rejected. Nothing was changed");
      } catch {
        toast.error("Could not reject that action. Please try again.");
      }
    });
  }

  return (
    <div className="flex flex-wrap gap-2">
      <Button type="button" onClick={handleApprove} disabled={busy} className="h-11 sm:h-9">
        {isApproving ? "Approving…" : "Approve"}
      </Button>
      <Button
        type="button"
        variant="ghost"
        onClick={handleReject}
        disabled={busy}
        className="h-11 sm:h-9"
      >
        {isRejecting ? "Rejecting…" : "Reject"}
      </Button>
    </div>
  );
}
