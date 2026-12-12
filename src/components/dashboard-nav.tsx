"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import {
  ActivityIcon,
  CheckCheckIcon,
  MoreHorizontalIcon,
  PlugIcon,
  SettingsIcon,
  WalletIcon,
  WorkflowIcon,
} from "lucide-react";
import { cn } from "cn";

import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";

type NavItem = {
  href: string;
  label: string;
  badge?: number;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
};

function buildItems(pendingApprovals: number): NavItem[] {
  return [
    { href: "/automations", label: "Automations", icon: WorkflowIcon },
    { href: "/activity", label: "Activity", icon: ActivityIcon },
    {
      href: "/approvals",
      label: "Approvals",
      badge: pendingApprovals,
      icon: CheckCheckIcon,
    },
    { href: "/spending", label: "Spending", icon: WalletIcon },
    { href: "/integrations", label: "Integrations", icon: PlugIcon },
    { href: "/settings", label: "Settings", icon: SettingsIcon },
  ];
}

function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

function CountBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span
      className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-signal px-1 font-mono text-[9px] leading-none text-primary-foreground"
      aria-label={`${count} waiting for approval`}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

/** Desktop sidebar navigation. */
export function DashboardNav({
  pendingApprovals,
}: {
  pendingApprovals: number;
}) {
  const pathname = usePathname();
  const items = buildItems(pendingApprovals);

  return (
    <nav aria-label="Dashboard" className="flex flex-col gap-0.5">
      {items.map((item, index) => {
        const active = isActive(pathname, item.href);
        const Icon = item.icon;
        const separated = index === 4;
        return (
          <div key={item.href} className={separated ? "mt-4 border-t border-hairline pt-4" : undefined}>
            <Link
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "relative flex min-h-9 items-center gap-2.5 rounded-md px-2.5 text-sm text-muted-foreground transition-colors duration-150 hover:bg-sidebar-accent hover:text-foreground",
                active && "bg-sidebar-accent font-medium text-foreground",
              )}
            >
              {active ? (
                <span
                  aria-hidden
                  className="absolute inset-y-1.5 left-0 w-[2px] rounded-full bg-signal"
                />
              ) : null}
              <Icon
                strokeWidth={1.5}
                className={cn(
                  "size-4 shrink-0",
                  active ? "text-signal" : "text-muted-foreground",
                )}
              />
              <span className="truncate">{item.label}</span>
              {item.badge ? (
                <span className="ml-auto">
                  <CountBadge count={item.badge} />
                </span>
              ) : null}
            </Link>
          </div>
        );
      })}
    </nav>
  );
}

/** Mobile bottom tab bar: five primary destinations, with More as a sheet. */
export function MobileTabBar({
  pendingApprovals,
}: {
  pendingApprovals: number;
}) {
  const pathname = usePathname();
  const [moreOpen, setMoreOpen] = useState(false);
  const items = buildItems(pendingApprovals);
  const primary = items.slice(0, 4);
  const moreActive =
    isActive(pathname, "/integrations") || isActive(pathname, "/settings");

  return (
    <div className="fixed inset-x-0 bottom-0 z-30 border-t border-hairline bg-background pb-[env(safe-area-inset-bottom)] md:hidden">
      <Drawer open={moreOpen} onOpenChange={setMoreOpen} showSwipeHandle>
        <DrawerContent>
          <DrawerHeader className="pb-1">
            <DrawerTitle className="font-display text-2xl">More</DrawerTitle>
            <DrawerDescription className="text-xs">
              Integrations and settings.
            </DrawerDescription>
          </DrawerHeader>
          <div className="flex flex-col px-2 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
            {items.slice(4).map((item) => {
              const Icon = item.icon;
              const active = isActive(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMoreOpen(false)}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex min-h-12 items-center gap-3 rounded-md px-3 text-sm text-muted-foreground",
                    active && "bg-muted text-foreground",
                  )}
                >
                  <Icon
                    strokeWidth={1.5}
                    className={cn("size-4", active && "text-signal")}
                  />
                  {item.label}
                </Link>
              );
            })}
          </div>
        </DrawerContent>
      </Drawer>

      <nav
        aria-label="Dashboard"
        className="grid grid-cols-5 items-stretch"
      >
        {primary.map((item) => {
          const active = isActive(pathname, item.href);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "relative flex min-h-14 flex-col items-center justify-center gap-1 text-[10px] tracking-wide text-muted-foreground transition-colors duration-150",
                active && "text-signal",
              )}
            >
              <span className="relative">
                <Icon strokeWidth={1.5} className="size-5" />
                {item.badge && item.badge > 0 ? (
                  <span className="absolute -right-2.5 -top-1.5 grid h-4 min-w-4 place-items-center rounded-full bg-signal px-1 font-mono text-[9px] leading-none text-primary-foreground">
                    {item.badge > 99 ? "99+" : item.badge}
                  </span>
                ) : null}
              </span>
              <span>{item.label}</span>
            </Link>
          );
        })}

        <button
          type="button"
          onClick={() => setMoreOpen((open) => !open)}
          aria-expanded={moreOpen}
          className={cn(
            "flex min-h-14 flex-col items-center justify-center gap-1 text-[10px] tracking-wide text-muted-foreground",
            moreActive && "text-signal",
          )}
        >
          <MoreHorizontalIcon strokeWidth={1.5} className="size-5" />
          <span>More</span>
        </button>
      </nav>
    </div>
  );
}
