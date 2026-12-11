import { AutomationCard } from "@/components/automations/automation-card";
import { NewAutomationForm } from "@/components/automations/new-automation-form";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getDb } from "@/lib/db";
import { describeRule } from "@/lib/engine/describe";
import { compiledRuleSchema } from "@/lib/engine/rule-schema";
import { listAutomations } from "@/lib/queries/automations";
import { requireUser } from "@/lib/session";

// Session and data reads are per-request; opt this route out of prerendering.
export const instant = false;

function describeCompiledRule(rule: Record<string, unknown>): string {
  const parsed = compiledRuleSchema.safeParse(rule);
  if (!parsed.success) {
    return "This automation's saved rule could not be read. Try deleting and recreating it.";
  }
  try {
    return describeRule(parsed.data);
  } catch {
    return "This automation's saved rule could not be read.";
  }
}

export default async function AutomationsPage() {
  const user = await requireUser();
  const automations = await listAutomations(getDb(), user.id);

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Automations</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Describe a rule in plain English, dry-run it on old mail, then let it
          run on new mail.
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

      <NewAutomationForm />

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
                about interviews&rdquo;. You can test it on your last 25 emails
                before turning it on.
              </CardDescription>
            </CardHeader>
          </Card>
        ) : (
          <div className="flex flex-col gap-3">
            {automations.map((automation) => (
              <AutomationCard
                key={automation.id}
                id={automation.id}
                name={automation.name}
                description={describeCompiledRule(automation.compiledRule)}
                mode={automation.mode}
                enabled={automation.enabled}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
