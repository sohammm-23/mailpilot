"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import {
  createIosTokenAction,
  revokeIosTokenAction,
  type CreatedIosToken,
} from "@/app/(dashboard)/settings/iphone/actions";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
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
  const [revokeId, setRevokeId] = useState<string | null>(null);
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
      toast.success("Token created. Copy it now.");
      router.refresh();
    });
  }

  async function copyToken(token: string) {
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
      toast.success("Token copied");
    } catch {
      toast.error("Could not copy. Select the token and copy it manually.");
    }
  }

  function handleRevoke(id: string) {
    if (revokingId) return;
    setRevokingId(id);
    void (async () => {
      const result = await revokeIosTokenAction({ id });
      setRevokingId(null);
      setRevokeId(null);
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
            className="h-10"
          />
        </div>
        <Button type="submit" disabled={isCreating} className="h-10">
          {isCreating ? "Creating…" : "Create token"}
        </Button>
      </form>

      {created ? (
        <div className="border-l-2 border-done pl-4">
          <p className="text-sm font-medium">
            Copy this token now. It is shown only once.
          </p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Paste it into your Shortcut as{" "}
            <code className="rounded-[3px] border border-hairline bg-surface px-1 py-0.5 font-mono">
              Authorization: Bearer …
            </code>
            . Anyone with it can trigger your automations, so keep it private.
          </p>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <code className="min-w-0 flex-1 break-all border-y border-hairline py-2 font-mono text-xs">
              {created.token}
            </code>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => void copyToken(created.token)}
                className="h-11 sm:h-8"
              >
                {copied ? "Copied" : "Copy"}
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setCreated(null)}
                className="h-11 sm:h-8"
              >
                Done
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      <div className="flex flex-col">
        {tokens.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No tokens yet. Create one to connect a Shortcut.
          </p>
        ) : (
          tokens.map((token) => (
            <div
              key={token.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-hairline py-3 text-sm last:border-b-0"
            >
              <span className="min-w-0 flex-1 truncate font-medium">
                {token.label || "iPhone"}
              </span>
              <span
                className={`inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.1em] ${
                  token.revokedAt ? "text-failed" : "text-done"
                }`}
              >
                <span
                  aria-hidden
                  className={`size-1.5 rounded-full ${
                    token.revokedAt ? "bg-failed" : "bg-done"
                  }`}
                />
                {token.revokedAt ? "Revoked" : "Active"}
              </span>
              <span className="font-mono text-[10px] text-muted-foreground">
                Created {formatDate(token.createdAt)}
              </span>
              <span className="font-mono text-[10px] text-muted-foreground">
                Last used{" "}
                {token.lastUsedAt ? formatDate(token.lastUsedAt) : "never"}
              </span>
              {!token.revokedAt ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={revokingId === token.id}
                  onClick={() => setRevokeId(token.id)}
                  className="h-11 text-muted-foreground hover:text-destructive sm:h-7"
                >
                  Revoke
                </Button>
              ) : null}
            </div>
          ))
        )}
      </div>

      <AlertDialog
        open={revokeId !== null}
        onOpenChange={(open) => {
          if (!open) setRevokeId(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke this token?</AlertDialogTitle>
            <AlertDialogDescription>
              Any Shortcut using it stops working immediately. You can create a
              new token and paste it into the Shortcut.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={revokingId !== null}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={revokingId !== null}
              onClick={() => {
                if (revokeId) handleRevoke(revokeId);
              }}
            >
              {revokingId ? "Revoking…" : "Revoke token"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
