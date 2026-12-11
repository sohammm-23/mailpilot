import { AutomationCard } from "@/components/automations/automation-card";
import { NewAutomationForm } from "@/components/automations/new-automation-form";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getDb } from "@/lib/db";
import { listAutomations } from "@/lib/queries/automations";
import { requireUser } from "@/lib/session";
import { getRegistry, parseStoredWorkflow } from "@/lib/workflow/app";
import { describeWorkflow } from "@/lib/workflow/describe";
import type { WorkflowRegistry } from "@/lib/workflow/registry";

import { buildWorkflowDisplay } from "./display";
import { MAX_AUTOMATION_TEXT_LENGTH } from "./schema";

// Session and data reads are per-request; opt this route out of prerendering.
export const instant = false;

type AutomationsPageProps = {
  searchParams: Promise<{ prompt?: string | string[] | undefined }>;
};

function firstParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

type AutomationView = {
  description: string;
  triggerTitle: string | null;
  triggerType: string | null;
  stepCount?: number;
};

/**
 * Describe a stored automation (v2 document, or a v1 rule migrated on read).
 * A row that cannot be parsed still renders, with a clear message, instead of
 * breaking the whole page.
 */
function viewAutomation(
  compiledRule: Record<string, unknown>,
  registry: WorkflowRegistry,
): AutomationView {
  try {
    const workflow = parseStoredWorkflow(compiledRule);
    const display = buildWorkflowDisplay(workflow, registry);
    return {
      description: describeWorkflow(workflow, registry),
      triggerTitle: display.trigger.title,
      triggerType: display.trigger.type,
      stepCount: display.steps.length,
    };
  } catch {
    return {
      description:
        "This automation's saved rule could not be read. Try deleting and recreating it.",
      triggerTitle: null,
      triggerType: null,
    };
  }
}

export default async function AutomationsPage({
  searchParams,
}: AutomationsPageProps) {
  const user = await requireUser();
  const params = await searchParams;
  const prompt = firstParam(params.prompt).slice(0, MAX_AUTOMATION_TEXT_LENGTH);
  const registry = getRegistry();
  const automations = await listAutomations(getDb(), user.id);

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Automations</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Describe a workflow in plain English, test it on recent data, then let
          it run on new events.
        </p>
      </div>

      <Card size="sm">
        <CardHeader>
          <CardTitle className="text-sm">How the trust modes work</CardTitle>
          <CardDescription className="text-xs">
            <span className="font-medium text-foreground">Suggest</span> only
            logs what it would do ·{" "}
            <span className="font-medium text-foreground">Ask first</span> waits
            for your approval on the Approvals page ·{" "}
            <span className="font-medium text-foreground">Auto</span> does it
            immediately. Every action is logged and can be undone.
          </CardDescription>
        </CardHeader>
      </Card>

      <NewAutomationForm key={prompt} initialText={prompt} />

      <section className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-sm font-medium text-muted-foreground">
            Your automations
          </h2>
          {automations.length > 0 ? (
            <span className="text-xs text-muted-foreground">
              {automations.length} total
            </span>
          ) : null}
        </div>

        {automations.length === 0 ? (
          <Card>
            <CardHeader>
              <CardTitle>No automations yet</CardTitle>
              <CardDescription>
                Start with a sentence like &ldquo;Star emails from recruiters
                about interviews&rdquo;. You can see every step and test it on
                recent data before turning it on.
              </CardDescription>
            </CardHeader>
          </Card>
        ) : (
          <div className="flex flex-col gap-3">
            {automations.map((automation) => {
              const view = viewAutomation(automation.compiledRule, registry);
              return (
                <AutomationCard
                  key={automation.id}
                  id={automation.id}
                  name={automation.name}
                  description={view.description}
                  mode={automation.mode}
                  enabled={automation.enabled}
                  triggerTitle={view.triggerTitle}
                  triggerType={view.triggerType}
                  stepCount={view.stepCount}
                />
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
