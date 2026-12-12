import Link from "next/link";

import {
  CommandMenuTrigger,
  CommandPalette,
} from "@/components/command-palette";
import { DashboardNav, MobileTabBar } from "@/components/dashboard-nav";
import { SignOutButton } from "@/components/sign-out-button";
import { Toaster } from "@/components/ui/sonner";
import { Wordmark } from "@/components/wordmark";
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
    <div className="flex min-h-full flex-1 bg-background">
      <aside className="sticky top-0 hidden h-dvh w-56 shrink-0 flex-col border-r border-hairline bg-sidebar px-3 py-6 md:flex">
        <Link
          href="/automations"
          className="rounded-md px-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/40"
          aria-label="mailpilot home"
        >
          <Wordmark />
        </Link>

        <div className="mt-5">
          <CommandMenuTrigger />
        </div>

        <div className="mt-6">
          <DashboardNav pendingApprovals={pendingApprovals} />
        </div>

        <div className="mt-auto flex flex-col gap-1 border-t border-hairline px-2 pt-4">
          <p
            className="truncate font-mono text-[11px] text-muted-foreground"
            title={user.email}
          >
            {user.email}
          </p>
          <SignOutButton />
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 border-b border-hairline bg-background pt-[env(safe-area-inset-top)] md:hidden">
          <div className="flex h-14 items-center justify-between gap-3 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))]">
            <Link
              href="/automations"
              className="rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/40"
              aria-label="mailpilot home"
            >
              <Wordmark />
            </Link>
            <div className="flex items-center gap-1">
              <CommandMenuTrigger variant="icon" />
              <SignOutButton />
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-4xl flex-1 px-5 pb-[calc(env(safe-area-inset-bottom)+6.5rem)] pt-8 md:px-10 md:pb-16 md:pt-12">
          {children}
        </main>
      </div>

      <MobileTabBar pendingApprovals={pendingApprovals} />
      <CommandPalette />
      <Toaster position="top-center" closeButton />
    </div>
  );
}
