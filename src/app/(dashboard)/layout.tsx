import Link from "next/link";

import { DashboardNav } from "@/components/dashboard-nav";
import { SignOutButton } from "@/components/sign-out-button";
import { Toaster } from "@/components/ui/sonner";
import { getDb } from "@/lib/db";
import { countPendingApprovals } from "@/lib/queries/approvals";
import { requireUser } from "@/lib/session";

// Every dashboard route reads the session cookie; render them per request.
export const instant = false;

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await requireUser();
  const pendingApprovals = await countPendingApprovals(getDb(), user.id);

  return (
    <div className="flex min-h-full flex-1 flex-col bg-background">
      <header className="sticky top-0 z-10 border-b border-border/70 bg-background/85 pt-[env(safe-area-inset-top)] backdrop-blur">
        <div className="mx-auto flex h-14 w-full max-w-5xl items-center gap-3 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] sm:gap-6 sm:pl-6 sm:pr-6">
          <Link
            href="/automations"
            className="flex shrink-0 items-center gap-2 font-mono text-sm font-medium tracking-tight"
          >
            <span className="grid size-7 place-items-center rounded-md bg-primary text-sm text-primary-foreground">
              ✈
            </span>
            mailpilot
          </Link>

          <DashboardNav pendingApprovals={pendingApprovals} />

          <div className="ml-auto flex min-w-0 items-center gap-2">
            <span
              className="hidden max-w-56 truncate text-sm text-muted-foreground sm:block"
              title={user.email}
            >
              {user.email}
            </span>
            <SignOutButton />
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 pb-[calc(env(safe-area-inset-bottom)+2rem)] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-8 sm:pl-6 sm:pr-6">
        {children}
      </main>

      <Toaster position="bottom-right" richColors closeButton />
    </div>
  );
}
