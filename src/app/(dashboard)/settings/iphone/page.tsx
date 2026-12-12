import Link from "next/link";
import { headers } from "next/headers";

import { getDb } from "@/lib/db";
import {
  createDrizzleIosTokenStore,
  listTokens,
} from "@/lib/ios/tokens";
import { requireUser } from "@/lib/session";

import { IosTokenManager, type IosTokenListItem } from "./ios-token-manager";
import { SetupGuides } from "./setup-guides";

export const instant = false;

function requestOrigin(headerList: Headers): string {
  const host =
    headerList.get("x-forwarded-host")?.split(",")[0]?.trim() ||
    headerList.get("host") ||
    "localhost:3000";
  const forwardedProto = headerList
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim();
  const proto =
    forwardedProto ||
    (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  return `${proto}://${host}`;
}

export default async function IphoneSettingsPage() {
  const user = await requireUser();
  const [rows, headerList] = await Promise.all([
    listTokens(createDrizzleIosTokenStore(getDb()), user.id),
    headers(),
  ]);

  const webhookUrl = `${requestOrigin(headerList)}/api/ios/event`;
  const tokens: IosTokenListItem[] = rows.map((row) => ({
    id: row.id,
    label: row.label,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
  }));
  const activeCount = tokens.filter((token) => !token.revokedAt).length;

  return (
    <div className="flex flex-col gap-10">
      <header>
        <Link
          href="/settings"
          className="link-underline font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground hover:text-foreground"
        >
          ← Settings
        </Link>
        <div className="mt-3 flex flex-wrap items-baseline gap-3">
          <h1 className="font-display text-4xl tracking-tight sm:text-5xl">
            iPhone Shortcuts
          </h1>
          <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">
            <span
              aria-hidden
              className={`size-1.5 rounded-full ${activeCount > 0 ? "bg-done" : "bg-muted-foreground/40"}`}
            />
            {activeCount > 0
              ? `${activeCount} token${activeCount === 1 ? "" : "s"} active`
              : "Not connected"}
          </span>
        </div>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
          Send iPhone events to mailpilot and receive commands back: reminders,
          calendar events, notifications, URLs, clipboard text and speech. iOS
          needs a Shortcut for every trigger. mailpilot cannot install them for
          you.
        </p>
      </header>

      <section className="flex flex-col gap-3 border-t border-hairline pt-6">
        <div>
          <h2 className="font-display text-2xl tracking-tight">Webhook URL</h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted-foreground">
            Every Shortcut posts JSON here with an{" "}
            <code className="rounded-[3px] border border-hairline bg-surface px-1 py-0.5 font-mono text-[0.8em]">
              Authorization: Bearer …
            </code>{" "}
            header.
          </p>
        </div>
        <code className="block w-full break-all border-y border-hairline py-3 font-mono text-xs">
          {webhookUrl}
        </code>
      </section>

      <section className="flex flex-col gap-3 border-t border-hairline pt-6">
        <div>
          <h2 className="font-display text-2xl tracking-tight">Tokens</h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted-foreground">
            Tokens identify your Shortcuts. The secret is shown once and stored
            only as a hash. Revoke a token here if a Shortcut or phone is lost.
          </p>
        </div>
        <IosTokenManager tokens={tokens} />
      </section>

      <section className="flex flex-col gap-2 border-t border-hairline pt-6">
        <h2 className="font-display text-3xl tracking-tight">
          Set up Shortcuts
        </h2>
        <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">
          Build each Shortcut once (about two minutes). Use the webhook URL and a
          token from above wherever a guide says <em>YOUR_TOKEN</em>.
        </p>
      </section>

      <SetupGuides webhookUrl={webhookUrl} />

      <section className="flex flex-col gap-2 border-t border-hairline pt-6">
        <h2 className="font-display text-3xl tracking-tight">
          What iPhone Shortcuts cannot do
        </h2>
        <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">
          mailpilot cannot read other apps&apos; notifications, see WhatsApp or
          Instagram message contents, or do background work without a Shortcuts
          automation firing. If a workflow that starts from Gmail needs to alert
          you, use{" "}
          <code className="rounded-[3px] border border-hairline bg-surface px-1 py-0.5 font-mono text-[0.8em]">
            push.notify
          </code>{" "}
          instead of an{" "}
          <code className="rounded-[3px] border border-hairline bg-surface px-1 py-0.5 font-mono text-[0.8em]">
            ios.*
          </code>{" "}
          action. iPhone actions only work when the Shortcut itself started the
          workflow.
        </p>
      </section>
    </div>
  );
}
