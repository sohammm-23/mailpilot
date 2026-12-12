import Link from "next/link";
import { ChevronRightIcon } from "lucide-react";

import { IntegrationMark } from "@/components/integrations/integration-mark";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { getDb } from "@/lib/db";
import { getGoogleAccount } from "@/lib/queries/settings";
import { requireUser } from "@/lib/session";
import { getRegistry } from "@/lib/workflow/app";
import type { Integration } from "@/lib/workflow/types";

export const instant = false;

type ConnectionTone = "done" | "pending" | "suggested" | "muted";

type ConnectionStatus = {
  label: string;
  href?: string;
  tone: ConnectionTone;
};

const TONE_DOT: Record<ConnectionTone, string> = {
  done: "bg-done",
  pending: "bg-pending",
  suggested: "bg-suggested",
  muted: "bg-muted-foreground/40",
};

const TONE_TEXT: Record<ConnectionTone, string> = {
  done: "text-done",
  pending: "text-pending",
  suggested: "text-suggested",
  muted: "text-muted-foreground",
};

function connectionStatus(
  integration: Integration,
  googleEmail: string | null,
): ConnectionStatus {
  switch (integration.connection) {
    case "google":
      return googleEmail
        ? { label: `Connected as ${googleEmail}`, tone: "done" }
        : { label: "Sign in again", href: "/", tone: "pending" };
    case "push":
      return {
        label: "Set up notifications",
        href: "/settings/notifications",
        tone: "suggested",
      };
    case "ios":
      return {
        label: "Set up iPhone Shortcuts",
        href: "/settings/iphone",
        tone: "suggested",
      };
    case "telegram":
      return { label: "Coming soon", tone: "muted" };
    case "none":
    default:
      return { label: "Built in", tone: "muted" };
  }
}

function ExampleLink({ phrase }: { phrase: string }) {
  return (
    <Link
      href={`/automations?prompt=${encodeURIComponent(phrase)}`}
      className="link-underline text-xs text-muted-foreground hover:text-foreground"
    >
      {phrase}
    </Link>
  );
}

function CapabilityList({
  heading,
  items,
}: {
  heading: string;
  items: Integration["triggers"] | Integration["actions"];
}) {
  return (
    <div className="flex flex-col gap-3">
      <h3 className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
        {heading}
      </h3>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          None. These steps only run inside a workflow.
        </p>
      ) : (
        <ul className="flex flex-col gap-4">
          {items.map((item) => (
            <li
              key={item.type}
              className="flex flex-col gap-1 border-b border-hairline pb-3 last:border-b-0 last:pb-0"
            >
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="text-sm font-medium">{item.title}</span>
                <code className="font-mono text-[10px] text-muted-foreground">
                  {item.type}
                </code>
              </div>
              <p className="text-sm leading-relaxed text-muted-foreground">
                {item.description}
              </p>
              {item.examples && item.examples.length > 0 ? (
                <ul className="flex flex-col items-start gap-1 pt-1">
                  {item.examples.slice(0, 4).map((example) => (
                    <li key={example}>
                      <ExampleLink phrase={example} />
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default async function IntegrationsPage() {
  const user = await requireUser();
  const registry = getRegistry();
  const integrations = registry.listIntegrations();
  const googleAccount = await getGoogleAccount(getDb(), user.id);

  return (
    <div className="flex flex-col gap-10">
      <header>
        <h1 className="font-display text-4xl tracking-tight sm:text-5xl">
          Integrations
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
          Every connected app adds triggers (what starts a workflow) and actions
          (what mailpilot can do). Pick an example to start from it.
        </p>
      </header>

      <div className="flex flex-col">
        {integrations.map((integration) => {
          const status = connectionStatus(
            integration,
            googleAccount?.email ?? null,
          );
          const triggerCount = integration.triggers.length;
          const actionCount = integration.actions.length;

          return (
            <article
              key={integration.id}
              className="border-b border-hairline py-6 first:pt-0 last:border-b-0 last:pb-0"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="flex min-w-0 items-start gap-3">
                  <IntegrationMark
                    id={integration.id}
                    title={integration.title}
                    description={integration.description}
                  />
                  <div className="flex min-w-0 flex-col gap-1">
                    <h2 className="font-display text-2xl leading-snug tracking-tight">
                      {integration.title}
                    </h2>
                    <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">
                      {integration.description}
                    </p>
                  </div>
                </div>
                {status.href ? (
                  <Link
                    href={status.href}
                    className={`inline-flex shrink-0 items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.1em] ${TONE_TEXT[status.tone]}`}
                  >
                    <span
                      aria-hidden
                      className={`size-1.5 rounded-full ${TONE_DOT[status.tone]}`}
                    />
                    {status.label}
                  </Link>
                ) : (
                  <span
                    className={`inline-flex shrink-0 items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.1em] ${TONE_TEXT[status.tone]}`}
                  >
                    <span
                      aria-hidden
                      className={`size-1.5 rounded-full ${TONE_DOT[status.tone]}`}
                    />
                    {status.label}
                  </span>
                )}
              </div>

              <Collapsible className="group mt-3">
                <CollapsibleTrigger className="group/trigger flex min-h-11 w-full items-center gap-2 border-t border-hairline pt-3 text-left font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/40">
                  <ChevronRightIcon
                    strokeWidth={1.5}
                    className="size-3.5 transition-transform duration-150 group-data-[panel-open]/trigger:rotate-90"
                  />
                  {triggerCount} trigger{triggerCount === 1 ? "" : "s"} ·{" "}
                  {actionCount} action{actionCount === 1 ? "" : "s"}
                </CollapsibleTrigger>

                <CollapsibleContent className="pt-4">
                  <div className="flex flex-col gap-6">
                    <CapabilityList
                      heading="Triggers: when this happens"
                      items={integration.triggers}
                    />
                    <CapabilityList
                      heading="Actions: what mailpilot can do"
                      items={integration.actions}
                    />

                    {integration.limitations &&
                    integration.limitations.length > 0 ? (
                      <div className="flex flex-col gap-1.5 border-l-2 border-pending pl-4">
                        <h3 className="font-mono text-[10px] uppercase tracking-[0.14em] text-pending">
                          Cannot do
                        </h3>
                        <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
                          {integration.limitations.map((limitation) => (
                            <li key={limitation}>{limitation}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </div>
                </CollapsibleContent>
              </Collapsible>
            </article>
          );
        })}
      </div>
    </div>
  );
}
