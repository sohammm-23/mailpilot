import Link from "next/link";

import {
  PushSettings,
  type PushDeviceView,
} from "@/app/(dashboard)/settings/notifications/push-settings";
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
    <div className="flex flex-col gap-10">
      <header>
        <Link
          href="/settings"
          className="link-underline font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground hover:text-foreground"
        >
          ← Settings
        </Link>
        <h1 className="mt-3 font-display text-4xl tracking-tight sm:text-5xl">
          Notifications
        </h1>
        <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
          Get a notification on your phone or computer when an automation does
          something you should know about.
        </p>
      </header>

      <section className="flex flex-col gap-4 border-t border-hairline pt-6">
        <div className="flex flex-wrap items-baseline gap-3">
          <h2 className="font-display text-2xl tracking-tight">
            Push notifications
          </h2>
          <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">
            <span
              aria-hidden
              className={`size-1.5 rounded-full ${publicKey ? "bg-done" : "bg-pending"}`}
            />
            {publicKey ? "Ready" : "Not configured"}
          </span>
        </div>
        <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">
          Notifications go only to devices where you enable them here. iPhone
          needs mailpilot added to the Home Screen first (iOS 16.4+).
        </p>
        {configurationError ? (
          <p className="border-l-2 border-destructive pl-3 text-xs text-destructive">
            {configurationError}
          </p>
        ) : null}
        <PushSettings publicKey={publicKey} devices={deviceViews} />
      </section>

      <p className="border-l border-hairline pl-3 text-xs leading-relaxed text-muted-foreground">
        On iPhone, notifications only arrive while mailpilot is added to the Home
        Screen and notifications are allowed. If you remove the Home Screen app,
        re-enable notifications here afterwards.
      </p>
    </div>
  );
}
