import Link from "next/link";

import { IntegrationIcon } from "@/components/integrations/integration-icon";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getDb } from "@/lib/db";
import { getGoogleAccount } from "@/lib/queries/settings";
import { requireUser } from "@/lib/session";
import { getRegistry } from "@/lib/workflow/app";
import type { Integration } from "@/lib/workflow/types";

export const instant = false;

type ConnectionStatus = {
  label: string;
  href?: string;
  className: string;
};

function connectionStatus(
  integration: Integration,
  googleEmail: string | null,
): ConnectionStatus {
  switch (integration.connection) {
    case "google":
      return googleEmail
        ? {
            label: `Connected as ${googleEmail}`,
            className: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
          }
        : {
            label: "Sign in again",
            href: "/",
            className: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
          };
    case "push":
      return {
        label: "Set up notifications",
        href: "/settings/notifications",
        className: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
      };
    case "ios":
      return {
        label: "Set up iPhone Shortcuts",
        href: "/settings/iphone",
        className: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
      };
    case "telegram":
      return {
        label: "Coming soon",
        className: "bg-muted text-muted-foreground",
      };
    case "none":
    default:
      return {
        label: "Built in",
        className: "bg-muted text-muted-foreground",
      };
  }
}

function ExampleButton({ phrase }: { phrase: string }) {
  return (
    <Link
      href={`/automations?prompt=${encodeURIComponent(phrase)}`}
      className={`${buttonVariants({
        variant: "outline",
        size: "sm",
      })} h-auto max-w-full justify-start py-1 text-left text-xs whitespace-normal`}
    >
      “{phrase}”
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
      <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {heading}
      </h3>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          None — these steps only run inside a workflow.
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((item) => (
            <li key={item.type} className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="text-sm font-medium">{item.title}</span>
                <code className="text-[0.65rem] text-muted-foreground">
                  {item.type}
                </code>
              </div>
              <p className="text-sm text-muted-foreground">{item.description}</p>
              {item.examples && item.examples.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {item.examples.slice(0, 4).map((example) => (
                    <ExampleButton key={example} phrase={example} />
                  ))}
                </div>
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
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          What can I automate?
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Every connected app adds triggers (things that start a workflow) and
          actions (things mailpilot can do). Tap an example to start from it.
        </p>
      </div>

      <div className="flex flex-col gap-4">
        {integrations.map((integration) => {
          const status = connectionStatus(
            integration,
            googleAccount?.email ?? null,
          );
          const triggerCount = integration.triggers.length;
          const actionCount = integration.actions.length;

          return (
            <Card key={integration.id}>
              <CardHeader>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted">
                      <IntegrationIcon
                        id={integration.id}
                        className="size-5 text-foreground/80"
                      />
                    </span>
                    <div className="flex min-w-0 flex-col gap-1">
                      <CardTitle>{integration.title}</CardTitle>
                      <CardDescription>{integration.description}</CardDescription>
                    </div>
                  </div>
                  {status.href ? (
                    <Link href={status.href} className="shrink-0">
                      <Badge variant="outline" className={status.className}>
                        {status.label}
                      </Badge>
                    </Link>
                  ) : (
                    <Badge
                      variant="outline"
                      className={`shrink-0 ${status.className}`}
                    >
                      {status.label}
                    </Badge>
                  )}
                </div>
              </CardHeader>

              <CardContent>
                <details className="group rounded-xl border border-border/70 bg-background">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 text-sm font-medium select-none">
                    <span>
                      {triggerCount} trigger{triggerCount === 1 ? "" : "s"} ·{" "}
                      {actionCount} action{actionCount === 1 ? "" : "s"}
                    </span>
                    <span className="text-xs text-muted-foreground group-open:hidden">
                      Show
                    </span>
                    <span className="hidden text-xs text-muted-foreground group-open:inline">
                      Hide
                    </span>
                  </summary>

                  <div className="flex flex-col gap-5 border-t border-border/70 p-3">
                    <CapabilityList
                      heading="Triggers — when this happens"
                      items={integration.triggers}
                    />
                    <CapabilityList
                      heading="Actions — what mailpilot can do"
                      items={integration.actions}
                    />

                    {integration.limitations &&
                    integration.limitations.length > 0 ? (
                      <div className="flex flex-col gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
                        <h3 className="text-xs font-medium uppercase tracking-wide text-amber-800 dark:text-amber-300">
                          Can’t do
                        </h3>
                        <ul className="flex list-disc flex-col gap-1 pl-4 text-sm text-amber-900 dark:text-amber-200">
                          {integration.limitations.map((limitation) => (
                            <li key={limitation}>{limitation}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </div>
                </details>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
