"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "cn";

type NavItem = {
  href: string;
  label: string;
  badge?: number;
};

export function DashboardNav({ pendingApprovals }: { pendingApprovals: number }) {
  const pathname = usePathname();

  const items: NavItem[] = [
    { href: "/automations", label: "Automations" },
    { href: "/spending", label: "Spending" },
    { href: "/integrations", label: "Integrations" },
    { href: "/activity", label: "Activity" },
    { href: "/approvals", label: "Approvals", badge: pendingApprovals },
    { href: "/settings", label: "Settings" },
  ];

  return (
    <nav
      aria-label="Dashboard"
      className="flex items-center gap-1 overflow-x-auto text-sm"
    >
      {items.map((item) => {
        const active =
          pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex min-h-11 shrink-0 items-center gap-1.5 rounded-md px-2.5 py-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
              active && "bg-muted text-foreground",
            )}
          >
            {item.label}
            {item.badge && item.badge > 0 ? (
              <span
                className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[0.65rem] font-medium text-primary-foreground"
                aria-label={`${item.badge} waiting for approval`}
              >
                {item.badge > 99 ? "99+" : item.badge}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
