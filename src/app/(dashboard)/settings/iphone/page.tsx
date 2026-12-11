import Link from "next/link";
import { headers } from "next/headers";

import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
    <div className="flex flex-col gap-6">
      <div>
        <Link
          href="/settings"
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          ← Settings
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">
            iPhone Shortcuts
          </h1>
          <Badge variant={activeCount > 0 ? "secondary" : "outline"}>
            {activeCount > 0
              ? `${activeCount} token${activeCount === 1 ? "" : "s"} active`
              : "Not connected"}
          </Badge>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          Send iPhone events to mailpilot and receive commands back — reminders,
          calendar events, notifications, URLs, clipboard text and speech. iOS
          needs a Shortcut for every trigger; mailpilot cannot install them for
          you.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Webhook URL</CardTitle>
          <CardDescription>
            Every Shortcut posts JSON here with an{" "}
            <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.8em]">
              Authorization: Bearer …
            </code>{" "}
            header.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <code className="block w-full break-all rounded-lg border border-border/70 bg-muted/40 px-3 py-2 font-mono text-xs">
            {webhookUrl}
          </code>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Tokens</CardTitle>
          <CardDescription>
            Tokens identify your Shortcuts. The secret is shown once and stored
            only as a hash; revoke a token here if a Shortcut or phone is lost.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <IosTokenManager tokens={tokens} />
        </CardContent>
      </Card>

      <div>
        <h2 className="text-lg font-semibold tracking-tight">Set up Shortcuts</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Build each Shortcut once (~2 minutes). Use the webhook URL and a token
          from above wherever a guide says <em>YOUR_TOKEN</em>.
        </p>
      </div>

      <SetupGuides webhookUrl={webhookUrl} />

      <div>
        <h2 className="text-lg font-semibold tracking-tight">
          What iPhone Shortcuts cannot do
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          mailpilot cannot read other apps&apos; notifications, see WhatsApp or
          Instagram message contents, or do background work without a Shortcuts
          automation firing. If a workflow that starts from Gmail needs to alert
          you, use <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.8em]">push.notify</code>{" "}
          instead of an <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.8em]">ios.*</code>{" "}
          action — iPhone actions only work when the Shortcut itself started the
          workflow.
        </p>
      </div>
    </div>
  );
}
