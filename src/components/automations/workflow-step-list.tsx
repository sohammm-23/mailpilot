import type { WorkflowDisplay } from "@/app/(dashboard)/automations/display";
import { RouteLine } from "@/components/route-line";

/**
 * The visual "when → steps" preview shown after compiling. Rendered from plain
 * data; never receives registry functions.
 */
export function WorkflowStepList({ display }: { display: WorkflowDisplay }) {
  return <RouteLine display={display} />;
}
