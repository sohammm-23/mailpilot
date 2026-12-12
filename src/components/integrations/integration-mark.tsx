"use client";

import { cn } from "cn";

import { IntegrationIcon } from "@/components/integrations/integration-icon";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card";

/**
 * Integration mark with a hover card. The mark stays a glyph; the card is the
 * only extra surface, so lists do not grow badges.
 */
export function IntegrationMark({
  id,
  title,
  description,
  className,
}: {
  id: string;
  title: string;
  description?: string;
  className?: string;
}) {
  return (
    <HoverCard>
      <HoverCardTrigger
        render={
          <span
            className={cn(
              "group/station inline-grid size-8 shrink-0 cursor-default place-items-center rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/40",
              className,
            )}
          />
        }
      >
        <IntegrationIcon id={id} className="size-5" />
      </HoverCardTrigger>
      <HoverCardContent
        side="right"
        className="w-64 border border-hairline bg-popover shadow-none ring-0"
      >
        <p className="text-sm font-medium">{title}</p>
        {description ? (
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {description}
          </p>
        ) : null}
      </HoverCardContent>
    </HoverCard>
  );
}
