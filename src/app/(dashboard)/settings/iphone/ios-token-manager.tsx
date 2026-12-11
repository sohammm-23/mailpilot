"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import {
  createIosTokenAction,
  revokeIosTokenAction,
  type CreatedIosToken,
} from "@/app/(dashboard)/settings/iphone/actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export type IosTokenListItem = {
  id: string;
  label: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
};

type Props = {
  tokens: IosTokenListItem[];
};

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

export function IosTokenManager({ tokens }: Props) {
  const router = useRouter();
  const [label, setLabel] = useState("");
  const [created, setCreated] = useState<CreatedIosToken | null>(null);
  const [copied, setCopied] = useState(false);
  const [isCreating, startCreate] = useTransition();
  const [revokingId, setRevokingId] = useState<string | null>(null);

  function handleCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isCreating) return;

    startCreate(async () => {
      const result = await createIosTokenAction({ label });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      setCreated(result.data);
      setCopied(false);
      setLabel("");
      toast.success("Token created — copy it now");
      router.refresh();
    });
  }

  async function copyToken(token: string) {
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
      toast.success("Token copied");
    } catch {
      toast.error("Could not copy — select the token and copy it manually");
    }
  }

  function handleRevoke(id: string) {
    if (revokingId) return;
    setRevokingId(id);
    void (async () => {
      const result = await revokeIosTokenAction({ id });
      setRevokingId(null);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success("Token revoked");
      router.refresh();
    })();
  }

  return (
    <div className="flex flex-col gap-4">
      <form onSubmit={handleCreate} className="flex flex-col gap-2 sm:flex-row">
        <div className="flex-1">
          <Label htmlFor="ios-token-label" className="sr-only">
            Token label
          </Label>
          <Input
            id="ios-token-label"
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            placeholder="Label, e.g. My iPhone"
            maxLength={80}
          />
        </div>
        <Button type="submit" disabled={isCreating}>
          {isCreating ? "Creating…" : "Create token"}
        </Button>
      </form>

      {created ? (
        <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/5 p-3">
          <p className="text-sm font-medium">
            Copy this token now — it is shown only once.
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Paste it into your Shortcut as{" "}
            <code className="rounded bg-muted px-1 py-0.5">
              Authorization: Bearer …
            </code>
            . Anyone with it can trigger your automations, so keep it private.
          </p>
          <div className="mt-2 flex flex-col gap-2 sm:flex-row">
            <code className="min-w-0 flex-1 break-all rounded-md bg-background/80 px-2 py-1.5 font-mono text-xs">
              {created.token}
            </code>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => void copyToken(created.token)}
              >
                {copied ? "Copied" : "Copy"}
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setCreated(null)}
              >
                Done
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      <div className="flex flex-col gap-2">
        {tokens.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No tokens yet. Create one to connect a Shortcut.
          </p>
        ) : (
          tokens.map((token) => (
            <div
              key={token.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border/70 px-3 py-2 text-sm"
            >
              <span className="min-w-0 flex-1 truncate font-medium">
                {token.label || "iPhone"}
              </span>
              {token.revokedAt ? (
                <Badge variant="destructive">Revoked</Badge>
              ) : (
                <Badge variant="secondary">Active</Badge>
              )}
              <span className="text-xs text-muted-foreground">
                Created {formatDate(token.createdAt)}
              </span>
              <span className="text-xs text-muted-foreground">
                Last used{" "}
                {token.lastUsedAt ? formatDate(token.lastUsedAt) : "never"}
              </span>
              {!token.revokedAt ? (
                <Button
                  type="button"
                  variant="destructive"
                  size="xs"
                  disabled={revokingId === token.id}
                  onClick={() => handleRevoke(token.id)}
                >
                  {revokingId === token.id ? "Revoking…" : "Revoke"}
                </Button>
              ) : null}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
