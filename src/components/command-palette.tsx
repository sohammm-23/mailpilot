"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ActivityIcon,
  CheckCheckIcon,
  MailIcon,
  PlugIcon,
  SearchIcon,
  SettingsIcon,
  WalletIcon,
  WorkflowIcon,
} from "lucide-react";

import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { cn } from "cn";

const PAGES = [
  { href: "/automations", label: "Automations", icon: WorkflowIcon },
  { href: "/activity", label: "Activity", icon: ActivityIcon },
  { href: "/approvals", label: "Approvals", icon: CheckCheckIcon },
  { href: "/spending", label: "Spending", icon: WalletIcon },
  { href: "/integrations", label: "Integrations", icon: PlugIcon },
  { href: "/settings", label: "Settings", icon: SettingsIcon },
] as const;

const EXAMPLES = [
  "Star emails from recruiters about interviews",
  "Archive newsletters from news@example.com",
  "Add meeting invites to my calendar",
  "Draft a polite reply to emails from my landlord",
] as const;

const OPEN_EVENT = "mailpilot:command";

export function CommandMenuTrigger({
  variant = "full",
}: {
  variant?: "full" | "icon";
}) {
  function open() {
    document.dispatchEvent(new Event(OPEN_EVENT));
  }

  if (variant === "icon") {
    return (
      <button
        type="button"
        onClick={open}
        aria-label="Search and commands"
        className="grid size-11 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/40"
      >
        <SearchIcon strokeWidth={1.5} className="size-4" />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={open}
      className="flex min-h-9 w-full items-center gap-2 rounded-md border border-hairline bg-surface px-2.5 text-sm text-muted-foreground transition-colors hover:border-route hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/40"
    >
      <SearchIcon strokeWidth={1.5} className="size-4 shrink-0" />
      <span className="truncate">Search</span>
      <KbdGroup className="ml-auto">
        <Kbd className="bg-transparent text-[10px] text-muted-foreground">⌘</Kbd>
        <Kbd className="bg-transparent text-[10px] text-muted-foreground">K</Kbd>
      </KbdGroup>
    </button>
  );
}

export function CommandPalette() {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((value) => !value);
      }
    }
    function onOpenEvent() {
      setOpen(true);
    }
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener(OPEN_EVENT, onOpenEvent);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener(OPEN_EVENT, onOpenEvent);
    };
  }, []);

  function go(href: string) {
    setOpen(false);
    router.push(href);
  }

  return (
    <CommandDialog
      open={open}
      onOpenChange={setOpen}
      title="Search mailpilot"
      description="Jump to a page or start an automation."
    >
      <Command className="rounded-none! bg-transparent p-0">
        <CommandInput placeholder="Jump to a page or start an automation" />
        <CommandList className="max-h-96">
          <CommandEmpty>No results.</CommandEmpty>
          <CommandGroup heading="Pages">
            {PAGES.map((page) => {
              const Icon = page.icon;
              return (
                <CommandItem
                  key={page.href}
                  value={`${page.label} ${page.href}`}
                  onSelect={() => go(page.href)}
                >
                  <Icon strokeWidth={1.5} />
                  {page.label}
                </CommandItem>
              );
            })}
          </CommandGroup>
          <CommandSeparator />
          <CommandGroup heading="Start an automation">
            <CommandItem
              value="New automation create composer"
              onSelect={() => go("/automations#new-automation")}
            >
              <MailIcon strokeWidth={1.5} />
              New automation
            </CommandItem>
            {EXAMPLES.map((example) => (
              <CommandItem
                key={example}
                value={example}
                onSelect={() =>
                  go(`/automations?prompt=${encodeURIComponent(example)}`)
                }
              >
                <span className="truncate text-muted-foreground">
                  {example}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
        <div
          className={cn(
            "flex items-center justify-between border-t border-hairline px-3 py-2 text-[11px] text-muted-foreground",
          )}
        >
          <span>Jump to a page or start from an example.</span>
          <KbdGroup>
            <Kbd>esc</Kbd>
          </KbdGroup>
        </div>
      </Command>
    </CommandDialog>
  );
}
