import {
  BellIcon,
  CalendarIcon,
  ClockIcon,
  HardDriveIcon,
  MailIcon,
  PlugIcon,
  SendIcon,
  SmartphoneIcon,
  SparklesIcon,
  TableIcon,
  WorkflowIcon,
} from "lucide-react";

import { cn } from "cn";

/**
 * One consistent icon per integration id. Registered integrations ship without
 * any UI metadata, so the mapping lives here; unknown ids fall back to a plug.
 *
 * A switch (rather than a map of component values) keeps the icon component
 * static per branch, which React's compiler/lint rules require.
 */
function iconProps(className?: string) {
  return {
    "aria-hidden": true as const,
    className: cn("size-4 shrink-0 text-muted-foreground", className),
  };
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
      return <CalendarIcon {...props} />;
    case "core":
      return <WorkflowIcon {...props} />;
    case "ai":
      return <SparklesIcon {...props} />;
    case "push":
      return <BellIcon {...props} />;
    case "ios":
      return <SmartphoneIcon {...props} />;
    case "schedule":
      return <ClockIcon {...props} />;
    case "telegram":
      return <SendIcon {...props} />;
    case "sheets":
      return <TableIcon {...props} />;
    case "drive":
      return <HardDriveIcon {...props} />;
    default:
      return <PlugIcon {...props} />;
  }
}
