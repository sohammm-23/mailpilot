import Link from "next/link";

import {
  PushSettings,
  type PushDeviceView,
} from "@/app/(dashboard)/settings/notifications/push-settings";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getPushVapidConfig } from "@/lib/env";
import { listPushDevices } from "@/lib/push/store";
import { requireUser } from "@/lib/session";

export const instant = false;

export default async function NotificationsSettingsPage() {
  const user = await requireUser();
  const devices = await listPushDevices(user.id);

  let publicKey: string | null = null;
  let configurationError: string | null = null;
  try {
    publicKey = getPushVapidConfig()?.publicKey ?? null;
  } catch (error) {
    configurationError =
      error instanceof Error ? error.message : "Push configuration is invalid.";
  }

  const deviceViews: PushDeviceView[] = devices.map((device) => ({
    id: device.id,
    endpoint: device.endpoint,
    userAgent: device.userAgent,
    createdAt: device.createdAt.toISOString(),
    lastUsedAt: device.lastUsedAt?.toISOString() ?? null,
  }));

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link
          href="/settings"
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          ← Settings
        </Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">
          Notifications
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Get a notification on your phone or computer when an automation does
          something you should know about.
        </p>
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle>Push notifications</CardTitle>
            {publicKey ? (
              <Badge variant="secondary">Ready</Badge>
            ) : (
              <Badge variant="outline">Not configured</Badge>
            )}
          </div>
          <CardDescription>
            Notifications go only to devices where you enable them here. iPhone
            needs mailpilot added to the Home Screen first (iOS 16.4+).
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {configurationError ? (
            <p className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {configurationError}
            </p>
          ) : null}
          <PushSettings publicKey={publicKey} devices={deviceViews} />
        </CardContent>
      </Card>

      <p className="rounded-lg border border-border/70 bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
        On iPhone, notifications only arrive while mailpilot is added to the Home
        Screen and notifications are allowed. If you remove the Home Screen app,
        re-enable notifications here afterwards.
      </p>
    </div>
  );
}
