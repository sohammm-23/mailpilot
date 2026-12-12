import Link from "next/link";
import { BellIcon, SmartphoneIcon } from "lucide-react";

import { formatDateTime, formatRelativeTime } from "@/app/(dashboard)/_lib/format";
import { LlmSettingsForm } from "@/components/settings/llm-settings-form";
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
    <div className="flex flex-col gap-10">
      <header>
        <h1 className="font-display text-4xl tracking-tight sm:text-5xl">
          Settings
        </h1>
        <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
          Model provider, Google connection and account controls.
        </p>
      </header>

      <section className="flex flex-col gap-4 border-t border-hairline pt-6">
        <div>
          <h2 className="font-display text-2xl tracking-tight">
            Model provider
          </h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted-foreground">
            Use mailpilot&apos;s shared free model, or bring your own key. Your
            key is encrypted at rest and never sent back to the browser.
          </p>
        </div>
        <LlmSettingsForm
          provider={llm?.provider ?? "default"}
          model={llm?.model ?? null}
          baseUrl={llm?.baseUrl ?? null}
          hasApiKey={llm?.hasApiKey ?? false}
        />
      </section>

      <section className="flex flex-col gap-4 border-t border-hairline pt-6">
        <div>
          <h2 className="font-display text-2xl tracking-tight">
            Google connection
          </h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted-foreground">
            mailpilot reads mail metadata and acts on your inbox only through
            automations you enable.
          </p>
        </div>
        <div className="flex flex-col gap-3">
          {googleAccount ? (
            <>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
                  Connected
                </span>
                <span className="font-medium">{googleAccount.email}</span>
              </div>
              <p className="text-sm text-muted-foreground">
                Last sync:{" "}
                {googleAccount.lastSyncedAt ? (
                  <span
                    title={formatDateTime(googleAccount.lastSyncedAt)}
                    className="font-mono text-xs text-foreground"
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

          <p className="border-l border-hairline pl-3 text-xs leading-relaxed text-muted-foreground">
            While the Google Cloud app is in testing mode, sign-ins expire every
            7 days. Sign in again from the home page to refresh access.
            Automations resume where they left off.
          </p>
        </div>
      </section>

      <section className="flex flex-col gap-2 border-t border-hairline pt-6">
        <h2 className="font-display text-2xl tracking-tight">Devices</h2>
        <div className="flex flex-col">
          <Link
            href="/settings/notifications"
            className="link-underline flex min-h-12 items-center gap-3 border-b border-hairline text-sm text-muted-foreground transition-colors hover:text-foreground"
          >
            <BellIcon strokeWidth={1.5} className="size-4" />
            <span className="flex flex-col gap-0.5">
              <span className="font-medium text-foreground">Notifications</span>
              <span className="text-xs">
                Get a push notification when an automation runs or needs your
                approval.
              </span>
            </span>
          </Link>

          <Link
            href="/settings/iphone"
            className="link-underline flex min-h-12 items-center gap-3 py-3 text-sm text-muted-foreground transition-colors hover:text-foreground"
          >
            <SmartphoneIcon strokeWidth={1.5} className="size-4" />
            <span className="flex flex-col gap-0.5">
              <span className="font-medium text-foreground">
                iPhone Shortcuts
              </span>
              <span className="text-xs">
                Trigger automations from a message, an app, a place, a time or
                focus.
              </span>
            </span>
          </Link>
        </div>
      </section>

      <section className="flex flex-col gap-1 border-t border-hairline pt-6 opacity-70">
        <div className="flex items-baseline gap-2">
          <h2 className="font-display text-2xl tracking-tight">Telegram</h2>
          <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
            Coming soon
          </span>
        </div>
        <p className="max-w-xl text-sm leading-relaxed text-muted-foreground">
          Approvals and daily briefings on Telegram. Not available yet.
        </p>
      </section>
    </div>
  );
}
