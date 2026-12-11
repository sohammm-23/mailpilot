import Link from "next/link";
import { BellIcon, SmartphoneIcon } from "lucide-react";

import { formatDateTime, formatRelativeTime } from "@/app/(dashboard)/_lib/format";
import { LlmSettingsForm } from "@/components/settings/llm-settings-form";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getDb } from "@/lib/db";
import { getGoogleAccount, getLlmSettings } from "@/lib/queries/settings";
import { requireUser } from "@/lib/session";

export const instant = false;

export default async function SettingsPage() {
  const user = await requireUser();
  const db = getDb();

  const [llm, googleAccount] = await Promise.all([
    getLlmSettings(db, user.id),
    getGoogleAccount(db, user.id),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          AI provider, Google connection, and account controls.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>AI provider</CardTitle>
          <CardDescription>
            Use mailpilot&apos;s shared free AI, or bring your own key. Your key
            is encrypted at rest and never sent back to the browser.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <LlmSettingsForm
            provider={llm?.provider ?? "default"}
            model={llm?.model ?? null}
            baseUrl={llm?.baseUrl ?? null}
            hasApiKey={llm?.hasApiKey ?? false}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Google connection</CardTitle>
          <CardDescription>
            mailpilot reads mail metadata and acts on your inbox only through
            automations you enable.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {googleAccount ? (
            <>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted-foreground">Connected as</span>
                <span className="font-medium">{googleAccount.email}</span>
                <Badge variant="secondary">Connected</Badge>
              </div>
              <p className="text-sm text-muted-foreground">
                Last sync:{" "}
                {googleAccount.lastSyncedAt ? (
                  <span
                    title={formatDateTime(googleAccount.lastSyncedAt)}
                    className="text-foreground"
                  >
                    {formatRelativeTime(googleAccount.lastSyncedAt)}
                  </span>
                ) : (
                  "not synced yet"
                )}
              </p>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              No Google account is connected yet. Sign in with Google from the
              home page to connect Gmail.
            </p>
          )}

          <p className="rounded-lg border border-border/70 bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
            Heads-up: while the Google Cloud app is in testing mode, sign-ins
            expire every 7 days. Sign in again from the home page to refresh
            access — automations resume where they left off.
          </p>
        </CardContent>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2">
        <Link
          href="/settings/notifications"
          className="rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <Card className="h-full transition-colors hover:bg-muted/40">
            <CardHeader>
              <div className="flex items-center gap-2">
                <BellIcon className="size-4" />
                <CardTitle>Notifications</CardTitle>
              </div>
              <CardDescription>
                Get a push notification when an automation runs or needs your
                approval.
              </CardDescription>
            </CardHeader>
          </Card>
        </Link>

        <Link
          href="/settings/iphone"
          className="rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <Card className="h-full transition-colors hover:bg-muted/40">
            <CardHeader>
              <div className="flex items-center gap-2">
                <SmartphoneIcon className="size-4" />
                <CardTitle>iPhone Shortcuts</CardTitle>
              </div>
              <CardDescription>
                Trigger automations from Message received, app opened, arrive,
                time, focus and more.
              </CardDescription>
            </CardHeader>
          </Card>
        </Link>
      </div>

      <Card className="opacity-70">
        <CardHeader>
          <div className="flex items-center gap-2">
            <CardTitle>Telegram</CardTitle>
            <Badge variant="outline">Coming soon</Badge>
          </div>
          <CardDescription>
            Get approvals and daily briefings on Telegram. This is not available
            yet.
          </CardDescription>
        </CardHeader>
      </Card>
    </div>
  );
}
