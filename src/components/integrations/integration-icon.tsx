import {
  BellIcon,
  CalendarDaysIcon,
  ClockIcon,
  FolderClosedIcon,
  MailIcon,
  PlayIcon,
  PlugIcon,
  RssIcon,
  SendIcon,
  SheetIcon,
  SmartphoneIcon,
  WorkflowIcon,
} from "lucide-react";

import { cn } from "cn";

/**
 * One consistent mark per integration id. Registered integrations ship without
 * UI metadata, so the mapping lives here; unknown ids fall back to a plug.
 *
 * Stroke width is always 1.5 so the marks read as one family. AI and core get
 * plain geometric glyphs: no sparkles, no stars.
 */
function iconProps(className?: string) {
  return {
    "aria-hidden": true as const,
    strokeWidth: 1.5,
    className: cn("size-4 shrink-0 text-muted-foreground", className),
  };
}

function DiamondMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden
      className={cn("size-4 shrink-0 text-muted-foreground", className)}
    >
      <path
        d="M8 2.5 13.5 8 8 13.5 2.5 8 8 2.5Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function FilterMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden
      className={cn("size-4 shrink-0 text-muted-foreground", className)}
    >
      <path
        d="M3.25 2.75v10.5M3.25 5.25h9.5M3.25 8h6M3.25 10.75h3.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function IntegrationIcon({
  id,
  className,
}: {
  id: string;
  className?: string;
}) {
  const props = iconProps(className);

  switch (id) {
    case "gmail":
      return <MailIcon {...props} />;
    case "calendar":
      return <CalendarDaysIcon {...props} />;
    case "core":
    case "filter":
      return <FilterMark className={className} />;
    case "ai":
      return <DiamondMark className={className} />;
    case "push":
      return <BellIcon {...props} />;
    case "ios":
      return <SmartphoneIcon {...props} />;
    case "schedule":
      return <ClockIcon {...props} />;
    case "telegram":
      return <SendIcon {...props} />;
    case "sheets":
      return <SheetIcon {...props} />;
    case "drive":
      return <FolderClosedIcon {...props} />;
    case "youtube":
      return <PlayIcon {...props} />;
    case "feeds":
      return <RssIcon {...props} />;
    case "workflow":
      return <WorkflowIcon {...props} />;
    default:
      return <PlugIcon {...props} />;
  }
}
